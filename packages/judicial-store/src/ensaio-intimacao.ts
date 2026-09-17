/**
 * Ensaio do fluxo "intimação do DJEN → alerta no processo → aviso ao cliente"
 * (entrega 006) com dados sintéticos, para conferir o funcionamento sem
 * esperar uma publicação real.
 *
 * Uso (na raiz do repositório):
 *
 *   bun run juridico:ensaio estado
 *   bun run juridico:ensaio preparar [--processo <CNJ>] [--sem-oab]
 *   bun run juridico:ensaio whatsapp --telefone +5531999999999
 *   bun run juridico:ensaio limpar
 *
 * `preparar` grava uma publicação sintética para um processo real do
 * escritório e roda o mesmo cruzamento da varredura: gera o alerta, o cartão
 * na tela do processo e enfileira a consulta ao tribunal (consulta verdadeira
 * do processo do escritório). Nada é enviado a ninguém.
 *
 * `whatsapp` cria um processo de ensaio com o telefone informado como cliente
 * autorizado, para o aviso e o resumo serem testados no próprio aparelho. A
 * consulta desse processo é cancelada na mesma transação — o número é
 * fictício e não deve ser procurado no tribunal. O envio só acontece quando
 * alguém aprova o aviso no painel.
 *
 * `limpar` remove o que o ensaio criou e confere que não sobrou nada. A
 * consulta e o snapshot do processo real são coleta verdadeira e permanecem.
 */
import { randomUUID } from 'node:crypto';

import { linkCommunicationsToCases } from './case-updates.js';
import {
  configureJudicialDatabase,
  describeDatabaseTarget,
  JudicialStore,
} from './index.js';

if (process.env.NODE_ENV === 'production')
  throw new Error('JURIDICO_PILOT_ONLY');

/** Acima de qualquer id real do DJEN (os observados têm 9 dígitos). */
const ENSAIO_DJEN_BASE = 9_000_000_000_000;
const ENSAIO_CASE_NUMBER = '9999999-99.2026.8.13.9999';
const ENSAIO_CASE_TITLE = 'ENSAIO — entrega 006 (dados sintéticos)';
const ENSAIO_CONTACT_NAME = 'ENSAIO — cliente de teste';
const ENSAIO_CONTENT =
  'ENSAIO — publicação sintética gerada por juridico:ensaio para conferir o fluxo da entrega 006. Não é uma intimação real.';

const argv = process.argv.slice(2);
const mode = argv.find((value) => !value.startsWith('--')) ?? 'preparar';
const option = (name: string) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
};
const flag = (name: string) => argv.includes(`--${name}`);

const url = configureJudicialDatabase();
console.log(`Banco de destino: ${describeDatabaseTarget(url)}`);
const store = new JudicialStore(url);

type Lawyer = {
  user_id: string;
  organization_id: string;
  name: string;
  oab: string;
};

async function lawyerWithOab(): Promise<Lawyer> {
  const result = await store.pool.query<Lawyer>(
    `SELECT o.user_id, o.organization_id, u.name,
       o.number || o.suffix || '/' || o.uf AS oab
     FROM judicial.lawyer_oabs o
     JOIN "User" u ON u.id=o.user_id AND u."organizationId"=o.organization_id AND u."isActive"=true
     WHERE o.revoked_at IS NULL
     ORDER BY o.confirmed_at LIMIT 1`,
  );
  const lawyer = result.rows[0];
  if (!lawyer)
    throw new Error(
      'Nenhuma OAB vinculada. Vincule uma em Intimações antes do ensaio.',
    );
  return lawyer;
}

/**
 * Grava a publicação sintética e roda o cruzamento real
 * (`linkCommunicationsToCases`), na mesma transação, como a varredura faz.
 */
async function publish(input: {
  lawyer: Lawyer;
  caseNumber: string;
  matched: boolean;
  cancelQuery: boolean;
}) {
  const db = await store.pool.connect();
  try {
    await db.query('BEGIN');
    // Id vindo do próprio banco: dois ensaios seguidos não colidem.
    const next = await db.query<{ djen_id: string }>(
      'SELECT COALESCE(max(djen_id), $1::bigint) + 1 AS djen_id FROM judicial.djen_communications WHERE djen_id>=$1',
      [ENSAIO_DJEN_BASE],
    );
    const djenId = Number(next.rows[0]!.djen_id);
    // Data civil de Brasília: é a data em que o DJEN disponibiliza.
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const id = randomUUID();
    await db.query(
      `INSERT INTO judicial.djen_communications(
         id,organization_id,user_id,djen_id,djen_hash,tribunal,court_unit,process_number,
         communication_type,document_type,medium,available_on,content,link,active,
         cancellation,recipients,lawyers,matched_oab,baseline)
       VALUES($1,$2,$3,$4,$5,'TJMG','ENSAIO — vara sintética',$6,'Intimação','Despacho','diario',
         $7::date,$8,NULL,true,NULL,'[]'::jsonb,'[]'::jsonb,$9,false)`,
      [
        id,
        input.lawyer.organization_id,
        input.lawyer.user_id,
        djenId,
        `ensaio-${djenId}`,
        input.caseNumber,
        today,
        ENSAIO_CONTENT,
        input.matched ? input.lawyer.oab : null,
      ],
    );
    const { links, unlinked } = await linkCommunicationsToCases(store, db, {
      organizationId: input.lawyer.organization_id,
      userId: input.lawyer.user_id,
      communications: [
        {
          id,
          djenId,
          processNumber: input.caseNumber,
          matchedOab: input.matched ? input.lawyer.oab : null,
          communicationType: 'Intimação',
          documentType: 'Despacho',
          medium: 'diario',
        },
      ],
    });
    if (input.cancelQuery)
      // Número fictício: a consulta nasce cancelada e o worker nunca a pega.
      await db.query(
        `UPDATE judicial.queries SET status='CANCELED', error_code='ENSAIO_SEM_CONSULTA'
         WHERE organization_id=$1 AND request_key LIKE $2 AND status='PENDING'`,
        [input.lawyer.organization_id, `djen:${djenId}:%`],
      );
    await db.query('COMMIT');
    return { djenId, links, unlinked };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

async function prepare() {
  const lawyer = await lawyerWithOab();
  const wanted = option('processo');
  const found = await store.pool.query<{
    id: string;
    process_number: string;
    title: string;
  }>(
    `SELECT k.id, k.process_number, k.title FROM judicial.cases k
     WHERE k.organization_id=$1
       AND ($2::text IS NULL OR regexp_replace(k.process_number,'\\D','','g')=regexp_replace($2,'\\D','','g'))
       AND EXISTS (SELECT 1 FROM judicial.grants g
         JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id
         WHERE g.case_id=k.id AND g.organization_id=k.organization_id AND g.revoked_at IS NULL
           AND c.phone=g.verified_phone AND c."optedOutAt" IS NULL)
     ORDER BY k.created_at LIMIT 1`,
    [lawyer.organization_id, wanted ?? null],
  );
  const target = found.rows[0];
  if (!target)
    throw new Error(
      wanted
        ? `Processo ${wanted} não encontrado com cliente autorizado neste escritório.`
        : 'Nenhum processo com cliente autorizado para o ensaio.',
    );
  // O alerta vai para o dono da OAB e para o responsável pelo processo. Quem
  // está conferindo o ensaio costuma não ser nenhum dos dois: --responsavel
  // passa o processo para essa pessoa (a mudança é permanente e fica dita).
  const wantedLawyer = option('responsavel');
  if (wantedLawyer) {
    const chosen = await store.pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM "User"
       WHERE "organizationId"=$1 AND "isActive"=true
         AND (id::text=$2 OR lower(email)=lower($2) OR lower(name)=lower($2))
       LIMIT 1`,
      [lawyer.organization_id, wantedLawyer],
    );
    const user = chosen.rows[0];
    if (!user) throw new Error(`Usuário não encontrado: ${wantedLawyer}`);
    await store.assignLawyer(
      lawyer.organization_id,
      user.id,
      target.id,
      user.id,
    );
    console.log(
      `Advogado responsável de ${target.process_number} agora é ${user.name} (continua assim depois do ensaio).`,
    );
  }
  const result = await publish({
    lawyer,
    caseNumber: target.process_number,
    matched: !flag('sem-oab'),
    cancelQuery: false,
  });
  console.log(
    `Publicação sintética ${result.djenId} gravada para ${lawyer.name} (OAB ${lawyer.oab}).`,
  );
  for (const link of result.links)
    console.log(
      `  processo ${target.process_number} · consulta: ${link.query} · avisados: ${link.notified}`,
    );
  console.log('');
  console.log('Agora, no painel:');
  console.log('  1. Alertas — deve aparecer "Nova intimação relacionada..."');
  console.log(`  2. Processos → ${target.title} → seção "Intimações do DJEN"`);
  console.log(
    '  3. A consulta ao tribunal é verdadeira e leva alguns minutos; use "Atualizar resultados".',
  );
  console.log(
    '  4. Encerre com "Não comunicar" (nada é enviado) e rode: bun run juridico:ensaio limpar',
  );
}

async function whatsapp() {
  const phone = option('telefone');
  if (!phone || !/^\+[1-9]\d{9,14}$/.test(phone))
    throw new Error(
      'Informe --telefone +5531999999999 (número que vai receber o aviso do ensaio).',
    );
  const lawyer = await lawyerWithOab();
  const org = lawyer.organization_id;
  const existing = await store.pool.query<{
    id: string;
    name: string | null;
    optedOutAt: Date | null;
  }>(
    'SELECT id, name, "optedOutAt" FROM "Contact" WHERE "organizationId"=$1 AND phone=$2',
    [org, phone],
  );
  let contactId = existing.rows[0]?.id;
  const reused = Boolean(contactId);
  if (existing.rows[0]?.optedOutAt) {
    if (!flag('reativar-optout'))
      throw new Error(
        'Este número pediu para não receber mensagens (opt-out). Use outro número ou repita com --reativar-optout para reativá-lo conscientemente.',
      );
    await store.pool.query(
      'UPDATE "Contact" SET "optedOutAt"=NULL,"updatedAt"=now() WHERE id=$1',
      [contactId],
    );
    console.log('Opt-out reativado por decisão explícita de quem executou.');
  }
  if (!contactId) {
    contactId = randomUUID();
    await store.pool.query(
      'INSERT INTO "Contact"(id,"organizationId",phone,name,"updatedAt") VALUES($1,$2,$3,$4,now())',
      [contactId, org, phone, ENSAIO_CONTACT_NAME],
    );
  }
  const owner = await store.pool.query<{ id: string }>(
    `SELECT id FROM "User" WHERE "organizationId"=$1 AND "isActive"=true
     ORDER BY CASE role WHEN 'OWNER' THEN 0 WHEN 'ADMIN' THEN 1 ELSE 2 END LIMIT 1`,
    [org],
  );
  const actor = owner.rows[0]!.id;
  const known = await store.pool.query<{ id: string }>(
    'SELECT id FROM judicial.cases WHERE organization_id=$1 AND process_number=$2',
    [org, ENSAIO_CASE_NUMBER],
  );
  let caseId = known.rows[0]?.id;
  if (!caseId) {
    const created = await store.createCaseWithGrant(
      org,
      actor,
      ENSAIO_CASE_NUMBER,
      ENSAIO_CASE_TITLE,
      contactId,
    );
    caseId = created.case.id;
  } else {
    const active = await store.pool.query(
      'SELECT 1 FROM judicial.grants WHERE organization_id=$1 AND case_id=$2 AND contact_id=$3 AND revoked_at IS NULL',
      [org, caseId, contactId],
    );
    if (!active.rowCount) await store.approve(org, actor, caseId, contactId);
  }
  const result = await publish({
    lawyer,
    caseNumber: ENSAIO_CASE_NUMBER,
    matched: !flag('sem-oab'),
    cancelQuery: true,
  });
  console.log(
    `Processo de ensaio ${ENSAIO_CASE_NUMBER} pronto com o número ${phone} autorizado` +
      `${reused ? ' (contato já existia e foi reaproveitado)' : ''}.`,
  );
  console.log(`Publicação sintética ${result.djenId} ligada ao ensaio.`);
  console.log('');
  console.log('Agora, no painel:');
  console.log(`  1. Processos → "${ENSAIO_CASE_TITLE}" → "Intimações do DJEN"`);
  console.log('  2. Revise o resumo e clique em "Aprovar e enviar aviso".');
  console.log(
    '  3. O aparelho recebe o aviso curto. Responda VER para receber o resumo.',
  );
  console.log(
    '     Fora da janela de 24 horas o aviso vai como template da Meta; se ele ficar "bloqueado",',
  );
  console.log(
    '     é o template que não aceitou o texto — mande qualquer mensagem ao número do escritório e repita.',
  );
  console.log('  4. Ao terminar: bun run juridico:ensaio limpar');
}

async function state() {
  const rows = await store.pool.query(
    `SELECT c.djen_id::text AS djen_id, c.process_number, c.acknowledged_at IS NOT NULL AS com_ciencia,
       (SELECT count(*) FROM judicial.deliveries d WHERE d.communication_id=c.id)::int AS entregas
     FROM judicial.djen_communications c
     WHERE c.djen_id>=$1 ORDER BY c.first_seen_at`,
    [ENSAIO_DJEN_BASE],
  );
  console.log(`Publicações de ensaio: ${rows.rowCount}`);
  for (const row of rows.rows) console.log(`  ${JSON.stringify(row)}`);
  const ensaioCase = await store.pool.query(
    'SELECT id FROM judicial.cases WHERE process_number=$1',
    [ENSAIO_CASE_NUMBER],
  );
  console.log(`Processo de ensaio cadastrado: ${ensaioCase.rowCount === 1}`);
}

async function clean() {
  const db = await store.pool.connect();
  try {
    await db.query('BEGIN');
    const comms = await db.query<{
      id: string;
      organization_id: string;
      first_seen_at: Date;
      process_number: string;
    }>(
      'SELECT id, organization_id, first_seen_at, process_number FROM judicial.djen_communications WHERE djen_id>=$1',
      [ENSAIO_DJEN_BASE],
    );
    const ids = comms.rows.map((row) => row.id);
    const since = comms.rows
      .map((row) => new Date(row.first_seen_at))
      .reduce<Date | undefined>(
        (oldest, at) => (!oldest || at < oldest ? at : oldest),
        undefined,
      );
    const ensaioCase = await db.query<{ id: string; organization_id: string }>(
      'SELECT id, organization_id FROM judicial.cases WHERE process_number=$1',
      [ENSAIO_CASE_NUMBER],
    );
    const caseId = ensaioCase.rows[0]?.id ?? null;

    // Alertas criados pelo cruzamento do ensaio (só os dos processos tocados).
    if (ids.length && since)
      await db.query(
        `DELETE FROM "Notification" n
         WHERE n.type='JUDICIAL_CASE_INTIMATION' AND n."createdAt">=$1
           AND n."entityId" IN (
             SELECT k.id::text FROM judicial.cases k
             JOIN judicial.djen_communications c
               ON c.organization_id=k.organization_id
              AND regexp_replace(c.process_number,'\\D','','g')=regexp_replace(k.process_number,'\\D','','g')
             WHERE c.id=ANY($2::uuid[]))`,
        [since, ids],
      );
    if (ids.length)
      await db.query(
        'DELETE FROM judicial.deliveries WHERE communication_id=ANY($1::uuid[])',
        [ids],
      );
    if (caseId) {
      await db.query('DELETE FROM judicial.deliveries WHERE case_id=$1', [
        caseId,
      ]);
      await db.query(
        'DELETE FROM judicial.snapshots WHERE case_id=$1 AND organization_id=$2',
        [caseId, ensaioCase.rows[0]!.organization_id],
      );
      await db.query('DELETE FROM judicial.queries WHERE case_id=$1', [caseId]);
      await db.query('DELETE FROM judicial.case_alerts WHERE case_id=$1', [
        caseId,
      ]);
    }
    // Consultas do ensaio que nunca coletaram nada. A consulta concluída de um
    // processo real é coleta verdadeira e fica.
    await db.query(
      `DELETE FROM judicial.queries q
       WHERE q.request_key LIKE 'djen:9%'
         AND NOT EXISTS (SELECT 1 FROM judicial.snapshots s WHERE s.query_id=q.id)`,
    );
    if (ids.length)
      await db.query(
        'DELETE FROM judicial.djen_communications WHERE id=ANY($1::uuid[])',
        [ids],
      );

    let contactId: string | null = null;
    if (caseId) {
      const grants = await db.query<{ contact_id: string }>(
        'SELECT DISTINCT contact_id FROM judicial.grants WHERE case_id=$1',
        [caseId],
      );
      contactId = grants.rows[0]?.contact_id ?? null;
      await db.query('DELETE FROM judicial.grants WHERE case_id=$1', [caseId]);
      await db.query('DELETE FROM judicial.cases WHERE id=$1', [caseId]);
    }
    // Contato, conversa e mensagens só saem quando foram criados pelo ensaio.
    if (contactId) {
      const contact = await db.query<{ phone: string; name: string | null }>(
        'SELECT phone, name FROM "Contact" WHERE id=$1',
        [contactId],
      );
      const row = contact.rows[0];
      if (row?.name === ENSAIO_CONTACT_NAME) {
        await db.query(
          'DELETE FROM judicial.inbound WHERE phone=$1 OR phone=$2',
          [row.phone, row.phone.replace(/^(\+55\d{2})9(\d{8})$/, '$1$2')],
        );
        await db.query(
          'DELETE FROM "Message" WHERE "conversationId" IN (SELECT id FROM "Conversation" WHERE "contactId"=$1)',
          [contactId],
        );
        await db.query('DELETE FROM "Conversation" WHERE "contactId"=$1', [
          contactId,
        ]);
        await db.query('DELETE FROM "Lead" WHERE "contactId"=$1', [contactId]);
        await db.query('DELETE FROM "Contact" WHERE id=$1', [contactId]);
      } else {
        console.log(
          'Contato já existia antes do ensaio: mantido, junto com a conversa dele.',
        );
      }
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
  const left = await store.pool.query<{
    comunicacoes: number;
    processos: number;
    entregas: number;
  }>(
    `SELECT
       (SELECT count(*)::int FROM judicial.djen_communications WHERE djen_id>=$1) AS comunicacoes,
       (SELECT count(*)::int FROM judicial.cases WHERE process_number=$2) AS processos,
       (SELECT count(*)::int FROM judicial.deliveries d
         JOIN judicial.cases k ON k.id=d.case_id WHERE k.process_number=$2) AS entregas`,
    [ENSAIO_DJEN_BASE, ENSAIO_CASE_NUMBER],
  );
  console.log(`Sobrou do ensaio: ${JSON.stringify(left.rows[0])}`);
}

try {
  if (mode === 'preparar') await prepare();
  else if (mode === 'whatsapp') await whatsapp();
  else if (mode === 'limpar') await clean();
  else if (mode === 'estado') await state();
  else throw new Error(`Modo desconhecido: ${mode}`);
} finally {
  await store.close();
}
