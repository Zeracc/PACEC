/**
 * Concorrência real da fila jurídica em PostgreSQL, com várias conexões —
 * o que o teste em PGlite (conexão única) não consegue medir.
 *
 *   bun run juridico:concorrencia
 *
 * Cria o banco descartável `pacec_juridico_conc` no mesmo servidor do banco
 * jurídico, aplica as migrations reais, mede e apaga o banco ao final. Não
 * toca o `pacec_juridico` nem envia mensagem: o provedor é uma função local.
 *
 * Mede: pedidos simultâneos de processos diferentes e do mesmo processo,
 * chave idempotente em paralelo, três workers disputando a fila, retentativa
 * e falha definitiva, worker morto no meio (lease vencida), webhook entregue
 * várias vezes, despacho simultâneo da fila de saída e reprocessamento pelo
 * painel (consulta que falhou e reenvio de envio incerto) em duplicidade e
 * cliente sem WhatsApp (vínculo por documento em paralelo e consulta dele).
 */
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import pg from 'pg';

import {
  configureJudicialDatabase,
  JudicialMessagingStore,
  JudicialStore,
} from './index.js';

const source = configureJudicialDatabase();
const admin = new URL(source);
const target = new URL(source);
target.pathname = '/pacec_juridico_conc';
const checks: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(
    `${ok ? 'ok  ' : 'FALHA'} - ${name}${detail ? ` (${detail})` : ''}`,
  );
  if (!ok) throw new Error(name);
  checks.push(name);
};

const root = new pg.Client({ connectionString: admin.toString() });
await root.connect();
await root.query('DROP DATABASE IF EXISTS pacec_juridico_conc WITH (FORCE)');
await root.query('CREATE DATABASE pacec_juridico_conc');
try {
  const setup = new pg.Client({ connectionString: target.toString() });
  await setup.connect();
  const prisma = new URL(
    '../../juridico-database/prisma/migrations/',
    import.meta.url,
  );
  for (const name of (await readdir(prisma)).sort()) {
    if (name === 'migration_lock.toml') continue;
    await setup.query(
      await readFile(new URL(`${name}/migration.sql`, prisma), 'utf8'),
    );
  }
  const judicial = new URL('../migrations/', import.meta.url);
  for (const name of (await readdir(judicial))
    .filter((n) => n.endsWith('.sql'))
    .sort())
    await setup.query(await readFile(new URL(name, judicial), 'utf8'));

  const org = randomUUID();
  const staff = randomUUID();
  await setup.query(
    'INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES($1,$2,$3,now())',
    [org, 'Concorrência', org],
  );
  await setup.query(
    'INSERT INTO "User"(id,"organizationId",email,name,"passwordHash",role,"updatedAt") VALUES($1,$2,$3,$4,$5,$6,now())',
    [staff, org, `${staff}@example.test`, 'Equipe', 'x', 'OWNER'],
  );
  await setup.query(
    `INSERT INTO "WhatsAppInstance"(id,"organizationId",provider,"externalInstanceId","displayName","updatedAt")
     VALUES($1,$2,'META_CLOUD','conc-instance','Conc',now())`,
    [randomUUID(), org],
  );
  await setup.end();

  // Três "workers"/conexões independentes, como processos separados.
  const stores = [0, 1, 2].map(() => new JudicialStore(target.toString()));
  const [a] = stores;
  try {
    const cases: { id: string; grant: string; number: string }[] = [];
    for (let i = 0; i < 6; i++) {
      const contact = randomUUID();
      const phone = `+55319000000${String(i).padStart(2, '0')}`;
      await a!.pool.query(
        'INSERT INTO "Contact"(id,"organizationId",phone,name,"updatedAt") VALUES($1,$2,$3,$4,now())',
        [contact, org, phone, `Cliente ${i}`],
      );
      const created = await a!.createCaseWithGrant(
        org,
        staff,
        `100000${i}-00.2026.8.13.0001`,
        `Processo ${i}`,
        contact,
      );
      cases.push({
        id: created.case.id,
        grant: created.grant.id,
        number: created.case.process_number,
      });
    }

    // 1. Seis pedidos ao mesmo tempo, processos diferentes, conexões diferentes.
    const pedidos = await Promise.allSettled(
      cases.map((c, i) =>
        stores[i % stores.length]!.request(org, staff, c.grant, randomUUID()),
      ),
    );
    check(
      'seis consultas simultâneas de processos diferentes entram todas na fila',
      pedidos.every((p) => p.status === 'fulfilled'),
      `${pedidos.filter((p) => p.status === 'fulfilled').length}/6`,
    );

    // 2. Quatro pedidos simultâneos do MESMO processo.
    const mesmo = await Promise.allSettled(
      [0, 1, 2, 3].map(() =>
        stores[0]!.request(org, staff, cases[0]!.grant, randomUUID()),
      ),
    );
    const recusados = mesmo.filter(
      (p) =>
        p.status === 'rejected' &&
        (p.reason as Error).message === 'QUERY_ALREADY_PENDING',
    );
    check(
      'pedido repetido do mesmo processo é recusado sem criar consulta duplicada',
      recusados.length === 4,
      `${recusados.length}/4 recusados com QUERY_ALREADY_PENDING`,
    );

    // 3. Mesma chave idempotente em paralelo, em processo sem fila: nunca
    // cria duas consultas — quem perde a corrida recebe erro, não duplicata.
    const novo = randomUUID();
    await a!.pool.query(
      'INSERT INTO "Contact"(id,"organizationId",phone,name,"updatedAt") VALUES($1,$2,$3,$4,now())',
      [novo, org, '+553190000099', 'Cliente idem'],
    );
    const idemCase = await a!.createCaseWithGrant(
      org,
      staff,
      '1000099-00.2026.8.13.0001',
      'Processo idempotência',
      novo,
    );
    const key = randomUUID();
    const idem = await Promise.allSettled(
      stores.map((s) => s.request(org, staff, idemCase.grant.id, key)),
    );
    const criadas = await a!.pool.query<{ n: number }>(
      'SELECT count(*)::int n FROM judicial.queries WHERE organization_id=$1 AND request_key=$2',
      [org, key],
    );
    check(
      'mesma chave em paralelo cria uma consulta só',
      criadas.rows[0]!.n === 1,
      `${criadas.rows[0]!.n} consulta(s); ${idem.filter((p) => p.status === 'fulfilled').length} chamada(s) aceita(s) de 3`,
    );
    // Repetir a mesma chave depois, já commitada, devolve a mesma consulta.
    const repetida = await a!.request(org, staff, idemCase.grant.id, key);
    const original = await a!.pool.query<{ id: string }>(
      'SELECT id FROM judicial.queries WHERE organization_id=$1 AND request_key=$2',
      [org, key],
    );
    check(
      'repetir a chave devolve a consulta existente, sem enfileirar de novo',
      repetida.id === original.rows[0]!.id,
    );

    // 4. Três workers disputando a fila: cada consulta é processada uma vez.
    const claimed: string[] = [];
    const drain = async (store: JudicialStore) => {
      for (;;) {
        const job = await store.claim();
        if (!job) return;
        claimed.push(job.id);
        await store.complete(job, {
          organizationId: org,
          caseId: job.case_id,
          processNumber: job.process_number,
          tribunal: 'TJMG_1G',
          collectedAt: new Date().toISOString(),
          complete: true,
          movements: [
            {
              occurredAt: '2026-09-16',
              description: 'Movimento',
              documentReference: null,
            },
          ],
          documents: [],
        });
      }
    };
    await Promise.all(stores.map((s) => drain(s)));
    const unique = new Set(claimed);
    check(
      'três workers em paralelo: nenhuma consulta processada duas vezes',
      unique.size === claimed.length,
      `${claimed.length} execuções, ${unique.size} consultas distintas`,
    );
    const pendentes = await a!.pool.query(
      "SELECT count(*)::int n FROM judicial.queries WHERE organization_id=$1 AND status<>'COMPLETED'",
      [org],
    );
    check(
      'nenhuma consulta ficou para trás',
      pendentes.rows[0].n === 0,
      `${pendentes.rows[0].n} não concluídas`,
    );
    const snaps = await a!.pool.query(
      'SELECT count(*)::int n FROM judicial.snapshots WHERE organization_id=$1',
      [org],
    );
    check(
      'um snapshot por consulta concluída',
      snaps.rows[0].n === claimed.length,
    );

    // 5. Falha com retentativa: volta para a fila e vira definitiva na terceira.
    await a!.request(org, staff, cases[2]!.grant, randomUUID());
    let tentativas = 0;
    for (;;) {
      await a!.pool.query(
        "UPDATE judicial.queries SET available_at=now() WHERE status='PENDING'",
      );
      const job = await a!.claim();
      if (!job) break;
      tentativas++;
      await a!.fail(job, 'COLLECTION_FAILED', true);
    }
    const final = await a!.pool.query<{
      status: string;
      attempts: number;
      error_code: string;
    }>(
      'SELECT status, attempts, error_code FROM judicial.queries WHERE case_id=$1 ORDER BY created_at DESC LIMIT 1',
      [cases[2]!.id],
    );
    check(
      'falha repetida tenta 3 vezes e encerra como FAILED, sem sumir',
      tentativas === 3 && final.rows[0]!.status === 'FAILED',
      `${tentativas} tentativas, status ${final.rows[0]!.status}/${final.rows[0]!.error_code}`,
    );

    // 6. Worker morto no meio: lease vencida é recuperada; após 3, vira FAILED.
    await a!.request(org, staff, cases[3]!.grant, randomUUID());
    const travada = await a!.claim();
    await a!.pool.query(
      "UPDATE judicial.queries SET lease_until=now()-interval '1 minute' WHERE id=$1",
      [travada!.id],
    );
    const retomada = await a!.claim();
    check(
      'consulta abandonada por worker morto é retomada por outro',
      retomada?.id === travada!.id && retomada!.attempts === 2,
      `tentativa ${retomada?.attempts}`,
    );
    await a!.pool.query(
      "UPDATE judicial.queries SET lease_until=now()-interval '1 minute', attempts=3 WHERE id=$1",
      [travada!.id],
    );
    await a!.claim();
    const exausta = await a!.pool.query<{ status: string; error_code: string }>(
      'SELECT status, error_code FROM judicial.queries WHERE id=$1',
      [travada!.id],
    );
    check(
      'lease esgotada após 3 tentativas fica FAILED/LEASE_EXHAUSTED (fila morta)',
      exausta.rows[0]!.status === 'FAILED' &&
        exausta.rows[0]!.error_code === 'LEASE_EXHAUSTED',
      `${exausta.rows[0]!.status}/${exausta.rows[0]!.error_code}`,
    );

    // 7. Webhook entregue várias vezes ao mesmo tempo (a Meta repete).
    const messaging = stores.map((s) => new JudicialMessagingStore(s));
    const externalId = `wamid.${randomUUID()}`;
    const inbound = {
      organizationId: org,
      instanceId: 'conc-instance',
      externalId,
      phone: '+5531900000000',
      text: `CONSULTAR ${cases[0]!.number}`,
    };
    const recebimentos = await Promise.allSettled(
      messaging.map((m) => m.accept(inbound)),
    );
    const aceitos = recebimentos.filter(
      (r) =>
        r.status === 'fulfilled' &&
        (r.value as { accepted?: boolean }).accepted,
    );
    const gravados = await a!.pool.query<{ n: number }>(
      'SELECT count(*)::int n FROM judicial.inbound WHERE organization_id=$1 AND external_id=$2',
      [org, externalId],
    );
    check(
      'mesmo recebimento entregue 3 vezes em paralelo grava uma vez só',
      gravados.rows[0]!.n === 1 && aceitos.length === 1,
      `${gravados.rows[0]!.n} recebimento(s), ${aceitos.length} aceito(s)`,
    );
    const respostas = await a!.pool.query<{ n: number }>(
      'SELECT count(*)::int n FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2',
      [org, inbound.phone],
    );
    check(
      'uma resposta por recebimento, sem duplicar mensagem ao cliente',
      respostas.rows[0]!.n === 1,
    );

    // 8. Uma resposta pronta na fila de saída e três processos despachando ao
    // mesmo tempo: o cliente recebe uma vez só.
    await a!.pool.query(
      "UPDATE judicial.deliveries SET status='CANCELED' WHERE organization_id=$1 AND status='PENDING'",
      [org],
    );
    await messaging[0]!.accept({
      organizationId: org,
      instanceId: 'conc-instance',
      externalId: `wamid.${randomUUID()}`,
      phone: '+5531900000001',
      text: 'oi',
    });
    const prontas = await a!.pool.query<{ n: number }>(
      "SELECT count(*)::int n FROM judicial.deliveries WHERE organization_id=$1 AND status='PENDING' AND query_id IS NULL",
      [org],
    );
    let enviados = 0;
    const envios = await Promise.all(
      messaging.map((m) =>
        m.dispatchOne(org, 'conc-instance', async () => {
          enviados++;
          return { providerMessageId: `prov-${randomUUID()}` };
        }),
      ),
    );
    check(
      'três processos despachando ao mesmo tempo enviam a mensagem uma vez só',
      prontas.rows[0]!.n === 1 && enviados === 1,
      `${prontas.rows[0]!.n} pendente(s), ${enviados} envio(s), ${envios.filter(Boolean).length} despacho(s)`,
    );
    const aceitas = await a!.pool.query<{ n: number }>(
      "SELECT count(*)::int n FROM judicial.deliveries WHERE organization_id=$1 AND status='ACCEPTED'",
      [org],
    );
    check(
      'a entrega enviada fica registrada uma única vez',
      aceitas.rows[0]!.n === 1,
    );

    // 9. Reprocessamento pelo painel: dois cliques ao mesmo tempo em
    // "Tentar novamente" na mesma consulta que falhou.
    const antesDoReprocesso = await a!.pool.query<{ n: number }>(
      'SELECT count(*)::int n FROM judicial.queries WHERE organization_id=$1 AND case_id=$2',
      [org, cases[3]!.id],
    );
    const reprocessos = await Promise.allSettled(
      stores.map((s) => s.retryQuery(org, staff, travada!.id)),
    );
    const voltaram = reprocessos.filter((r) => r.status === 'fulfilled');
    const reposta = await a!.pool.query<{ status: string; attempts: number }>(
      'SELECT status, attempts FROM judicial.queries WHERE id=$1',
      [travada!.id],
    );
    const totalDoCaso = await a!.pool.query<{ n: number }>(
      'SELECT count(*)::int n FROM judicial.queries WHERE organization_id=$1 AND case_id=$2',
      [org, cases[3]!.id],
    );
    check(
      'reprocessar em duplicidade devolve a mesma consulta à fila, sem criar outra',
      voltaram.length === 1 &&
        reposta.rows[0]!.status === 'PENDING' &&
        reposta.rows[0]!.attempts === 0 &&
        totalDoCaso.rows[0]!.n === antesDoReprocesso.rows[0]!.n,
      `${voltaram.length} aceito(s) de 3, ${totalDoCaso.rows[0]!.n} consulta(s) no processo (antes: ${antesDoReprocesso.rows[0]!.n})`,
    );
    const reivindicada = await a!.claim();
    check(
      'a consulta reprocessada volta a ser executada, na tentativa 1',
      reivindicada?.id === travada!.id && reivindicada!.attempts === 1,
      `tentativa ${reivindicada?.attempts}`,
    );
    await a!.fail(reivindicada!, 'COLLECTION_FAILED', false);

    // 10. Reenvio manual de envio incerto, clicado em duplicidade.
    const incertoPhone = '+5531900000002';
    await messaging[0]!.accept({
      organizationId: org,
      instanceId: 'conc-instance',
      externalId: `wamid.${randomUUID()}`,
      phone: incertoPhone,
      text: 'oi',
    });
    await messaging[0]!.dispatchOne(org, 'conc-instance', async () => {
      throw new Error('timeout');
    });
    const incerta = await a!.pool.query<{ id: string; status: string }>(
      'SELECT id, status FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2',
      [org, incertoPhone],
    );
    const semConfirmar = await Promise.allSettled([
      messaging[0]!.retryDelivery(org, staff, incerta.rows[0]!.id),
    ]);
    const reenvios = await Promise.allSettled(
      messaging.map((m) =>
        m.retryDelivery(org, staff, incerta.rows[0]!.id, {
          confirmUncertain: true,
        }),
      ),
    );
    check(
      'envio incerto só volta à fila com confirmação, e um clique duplicado não conta duas vezes',
      incerta.rows[0]!.status === 'UNKNOWN' &&
        semConfirmar[0]!.status === 'rejected' &&
        reenvios.filter((r) => r.status === 'fulfilled').length === 1,
      `${reenvios.filter((r) => r.status === 'fulfilled').length} aceito(s) de 3`,
    );
    let reenviados = 0;
    await Promise.all(
      messaging.map((m) =>
        m.dispatchOne(org, 'conc-instance', async () => {
          reenviados++;
          return { providerMessageId: `prov-${randomUUID()}` };
        }),
      ),
    );
    const depois = await a!.pool.query<{ status: string }>(
      'SELECT status FROM judicial.deliveries WHERE id=$1',
      [incerta.rows[0]!.id],
    );
    const naConversa = await a!.pool.query<{ n: number }>(
      'SELECT count(*)::int n FROM "Message" WHERE "organizationId"=$1 AND "clientMessageId"=$2',
      [org, incerta.rows[0]!.id],
    );
    check(
      'a mensagem reenviada sai uma vez só e a conversa do painel não duplica',
      reenviados === 1 &&
        depois.rows[0]!.status === 'ACCEPTED' &&
        naConversa.rows[0]!.n === 1,
      `${reenviados} envio(s), ${naConversa.rows[0]!.n} mensagem(ns) na conversa`,
    );

    // 9. Cliente sem WhatsApp (entrega 010): migration reaplicada sem erro,
    // o mesmo documento aprovado em paralelo vira um vínculo só, e três
    // workers disputando a consulta desse vínculo processam uma vez.
    const reapply = await a!.pool.connect();
    try {
      await reapply.query(
        await readFile(
          new URL('011_client_without_whatsapp.sql', judicial),
          'utf8',
        ),
      );
    } finally {
      reapply.release();
    }
    const semNumero = await a!.createCaseWithClientDocument(
      org,
      staff,
      '1000200-00.2026.8.13.0001',
      'Processo sem WhatsApp',
      {
        name: 'Cliente sem WhatsApp',
        documentType: 'RG',
        document: 'MG1234567',
      },
    );
    await a!.revoke(org, staff, semNumero.grant.id);
    const documento = await Promise.allSettled(
      stores.map((s) =>
        s.approveClientDocument(org, staff, semNumero.case.id, {
          name: 'Cliente sem WhatsApp',
          documentType: 'RG',
          document: 'MG1234567',
        }),
      ),
    );
    const vinculos = await a!.pool.query<{ id: string }>(
      'SELECT id FROM judicial.grants WHERE case_id=$1 AND revoked_at IS NULL',
      [semNumero.case.id],
    );
    check(
      'mesmo CPF/RG aprovado em paralelo gera um vínculo ativo só',
      vinculos.rows.length === 1 &&
        documento.filter((p) => p.status === 'fulfilled').length === 1,
      `${vinculos.rows.length} vínculo(s) ativo(s)`,
    );
    // A fila é global: o que outras seções deixaram não entra na medição.
    await a!.pool.query(
      "UPDATE judicial.queries SET status='CANCELED' WHERE status IN ('PENDING','PROCESSING')",
    );
    await a!.request(org, staff, vinculos.rows[0]!.id, randomUUID());
    const semNumeroClaimed: string[] = [];
    await Promise.all(
      stores.map(async (s) => {
        const job = await s.claim();
        if (job) semNumeroClaimed.push(job.case_id);
      }),
    );
    check(
      'consulta de cliente sem WhatsApp é reivindicada por um worker só',
      semNumeroClaimed.length === 1 &&
        semNumeroClaimed[0] === semNumero.case.id,
      `${semNumeroClaimed.length} reivindicação(ões)`,
    );
  } finally {
    for (const s of stores) await s.close();
  }
} finally {
  await root.query('DROP DATABASE IF EXISTS pacec_juridico_conc WITH (FORCE)');
  await root.end();
}
console.log(`\n${checks.length} verificações de concorrência aprovadas`);
