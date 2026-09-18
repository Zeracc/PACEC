/**
 * Ensaio para gravação de conteúdo: mesmo mecanismo de
 * `juridico:ensaio whatsapp` (entrega 006), com processo e textos
 * apresentáveis em vídeo em vez das etiquetas "ENSAIO".
 *
 * O processo é fictício; quem recebe é um número real, cadastrado pelo
 * responsável no painel. A consulta ao tribunal nasce CANCELADA na mesma
 * transação — nada é consultado no TJMG. Nenhuma mensagem sai sem alguém
 * aprovar o aviso no painel.
 *
 * Uso (na raiz do repositório):
 *   bun --env-file=.env.juridico packages/judicial-store/src/ensaio-conteudo.ts processo
 *   bun --env-file=.env.juridico packages/judicial-store/src/ensaio-conteudo.ts intimacao
 *   bun --env-file=.env.juridico packages/judicial-store/src/ensaio-conteudo.ts estado
 *   bun --env-file=.env.juridico packages/judicial-store/src/ensaio-conteudo.ts limpar
 *
 * Entre `processo` e `intimacao`, o responsável autoriza o próprio número em
 * Processos → o processo → "Autorizar outro contato".
 *
 * O que o ensaio criou é identificado por dois marcadores, e não por texto na
 * tela: o número do processo abaixo e djen_id acima de CONTEUDO_DJEN_BASE.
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

/** Acima de qualquer id real do DJEN e do ensaio da entrega 006. */
const CONTEUDO_DJEN_BASE = 9_500_000_000_000;
const CASE_NUMBER = '5001427-27.2026.8.13.0024';
const CASE_TITLE = 'Ação de indenização — atraso na entrega de imóvel';
const COURT_UNIT = '3ª Vara Cível da Comarca de Belo Horizonte';
const CONTENT =
  '<p>Intimação da parte autora acerca da decisão proferida nos autos.</p>' +
  '<p>Vistos. Defiro o pedido de cumprimento de sentença. Intime-se a parte ' +
  'executada para, no prazo de 15 (quinze) dias, efetuar o pagamento do ' +
  'débito, sob pena de multa de 10% e honorários advocatícios de 10%, na ' +
  'forma do art. 523 do CPC.</p>' +
  '<p>Belo Horizonte, na data da assinatura eletrônica.</p>';

const url = configureJudicialDatabase();
console.log(`Banco de destino: ${describeDatabaseTarget(url)}`);
const store = new JudicialStore(url);
const mode = process.argv[2] ?? 'estado';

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
      'Nenhuma OAB vinculada. Vincule uma em Equipe → Advogados.',
    );
  return lawyer;
}

async function findCase(org: string) {
  const result = await store.pool.query<{ id: string }>(
    'SELECT id FROM judicial.cases WHERE organization_id=$1 AND process_number=$2',
    [org, CASE_NUMBER],
  );
  return result.rows[0]?.id;
}

/** Cria só o processo: quem recebe é cadastrado depois, pelo painel. */
async function processo() {
  const lawyer = await lawyerWithOab();
  const org = lawyer.organization_id;
  const existing = await findCase(org);
  if (existing) {
    console.log('Processo do ensaio já existia; nada foi recriado.');
  } else {
    await store.pool.query(
      `INSERT INTO judicial.cases(id,organization_id,process_number,title,tribunal,assigned_lawyer_id)
       VALUES($1,$2,$3,$4,'TJMG_1G',$5)`,
      [randomUUID(), org, CASE_NUMBER, CASE_TITLE, lawyer.user_id],
    );
    console.log(`Processo fictício criado: ${CASE_TITLE} — ${CASE_NUMBER}`);
  }
  console.log(`Advogado responsável: ${lawyer.name} (OAB ${lawyer.oab})`);
  console.log('');
  console.log('Agora, no painel:');
  console.log(`  1. Processos → "${CASE_TITLE}" → "Autorizar outro contato".`);
  console.log('  2. Cadastre o número que vai receber no WhatsApp.');
  console.log('  3. Depois rode o modo `intimacao`.');
}

/** Publica a intimação sintética ligada ao processo, sem tocar no tribunal. */
async function intimacao() {
  const lawyer = await lawyerWithOab();
  const org = lawyer.organization_id;
  const caseId = await findCase(org);
  if (!caseId) throw new Error('Rode antes o modo `processo`.');
  const grants = await store.pool.query<{ name: string | null; phone: string }>(
    `SELECT c.name, c.phone FROM judicial.grants g
     JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id
     WHERE g.organization_id=$1 AND g.case_id=$2 AND g.revoked_at IS NULL`,
    [org, caseId],
  );
  if (!grants.rowCount)
    throw new Error(
      'Nenhum contato autorizado neste processo. Cadastre o número no painel antes.',
    );
  for (const row of grants.rows)
    console.log(`Contato autorizado: ${row.name ?? 'sem nome'} · ${row.phone}`);

  const db = await store.pool.connect();
  try {
    await db.query('BEGIN');
    const next = await db.query<{ djen_id: string }>(
      'SELECT COALESCE(max(djen_id), $1::bigint) + 1 AS djen_id FROM judicial.djen_communications WHERE djen_id>=$1',
      [CONTEUDO_DJEN_BASE],
    );
    const djenId = Number(next.rows[0]!.djen_id);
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
       VALUES($1,$2,$3,$4,$5,'TJMG',$6,$7,'Intimação','Despacho','diario',
         $8::date,$9,NULL,true,NULL,'[]'::jsonb,'[]'::jsonb,$10,false)`,
      [
        id,
        org,
        lawyer.user_id,
        djenId,
        `conteudo-${djenId}`,
        COURT_UNIT,
        CASE_NUMBER,
        today,
        CONTENT,
        lawyer.oab,
      ],
    );
    const { links } = await linkCommunicationsToCases(store, db, {
      organizationId: org,
      userId: lawyer.user_id,
      communications: [
        {
          id,
          djenId,
          processNumber: CASE_NUMBER,
          matchedOab: lawyer.oab,
          communicationType: 'Intimação',
          documentType: 'Despacho',
          medium: 'diario',
        },
      ],
    });
    // Processo fictício: a consulta nasce cancelada e o worker nunca a pega.
    await db.query(
      `UPDATE judicial.queries SET status='CANCELED', error_code='ENSAIO_SEM_CONSULTA'
       WHERE organization_id=$1 AND request_key LIKE $2 AND status='PENDING'`,
      [org, `djen:${djenId}:%`],
    );
    await db.query('COMMIT');
    console.log(
      `Intimação sintética ${djenId} ligada ao processo (${links.length} vínculo).`,
    );
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
  console.log('');
  console.log('Agora, no painel:');
  console.log(`  1. Processos → "${CASE_TITLE}" → "Intimações do DJEN".`);
  console.log('  2. Edite o resumo que vai ao cliente e clique em aprovar.');
  console.log(
    '  3. O celular recebe o aviso curto. Responda VER para o resumo.',
  );
  console.log('     Mande antes qualquer mensagem ao número do escritório:');
  console.log(
    '     fora da janela de 24 horas o aviso exige template aprovado.',
  );
  console.log('  4. Ao terminar, rode o modo `limpar`.');
}

async function estado() {
  const lawyer = await lawyerWithOab();
  const org = lawyer.organization_id;
  const caseId = await findCase(org);
  console.log(`Processo ${CASE_NUMBER}: ${caseId ? 'cadastrado' : 'ausente'}`);
  if (!caseId) return;
  const blocks: [string, string, unknown[]][] = [
    [
      'Contatos autorizados',
      `SELECT c.name, c.phone, c."optedOutAt" IS NOT NULL AS opt_out
       FROM judicial.grants g JOIN "Contact" c ON c.id=g.contact_id
       WHERE g.case_id=$1 AND g.revoked_at IS NULL`,
      [caseId],
    ],
    [
      'Intimações do ensaio',
      `SELECT djen_id, available_on::text, acknowledged_at IS NOT NULL AS ciente
       FROM judicial.djen_communications
       WHERE organization_id=$1 AND djen_id>=$2`,
      [org, CONTEUDO_DJEN_BASE],
    ],
    [
      'Consultas',
      'SELECT request_key, status, error_code FROM judicial.queries WHERE case_id=$1',
      [caseId],
    ],
    [
      'Envios',
      `SELECT kind, status, failure_code, summary_released_at IS NOT NULL AS resumo_liberado
       FROM judicial.deliveries WHERE case_id=$1 ORDER BY created_at`,
      [caseId],
    ],
  ];
  for (const [label, text, params] of blocks) {
    const rows = (await store.pool.query(text, params)).rows;
    console.log(`\n${label}: ${rows.length}`);
    rows.forEach((row) => console.log('   ', JSON.stringify(row)));
  }
}

async function limpar() {
  const lawyer = await lawyerWithOab();
  const org = lawyer.organization_id;
  const caseId = await findCase(org);
  const db = await store.pool.connect();
  try {
    await db.query('BEGIN');
    if (caseId) {
      await db.query('DELETE FROM judicial.deliveries WHERE case_id=$1', [
        caseId,
      ]);
      await db.query('DELETE FROM judicial.snapshots WHERE case_id=$1', [
        caseId,
      ]);
      await db.query('DELETE FROM judicial.queries WHERE case_id=$1', [caseId]);
      await db.query('DELETE FROM judicial.case_alerts WHERE case_id=$1', [
        caseId,
      ]);
      await db.query('DELETE FROM judicial.grants WHERE case_id=$1', [caseId]);
      await db.query(
        'DELETE FROM "Notification" WHERE "organizationId"=$1 AND "entityType"=$2 AND "entityId"=$3',
        [org, 'JUDICIAL_CASE', caseId],
      );
    }
    await db.query(
      'DELETE FROM judicial.djen_communications WHERE organization_id=$1 AND djen_id>=$2',
      [org, CONTEUDO_DJEN_BASE],
    );
    if (caseId)
      await db.query('DELETE FROM judicial.cases WHERE id=$1', [caseId]);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
  const left = await store.pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM judicial.djen_communications WHERE organization_id=$1 AND djen_id>=$2',
    [org, CONTEUDO_DJEN_BASE],
  );
  console.log(
    `Processo ${CASE_NUMBER}: ${(await findCase(org)) ? 'AINDA EXISTE' : 'removido'}. Intimações do ensaio restantes: ${left.rows[0]!.n}.`,
  );
  console.log(
    'O contato cadastrado no painel permanece: é um número real, que pode estar em uso em outros processos.',
  );
}

try {
  if (mode === 'processo') await processo();
  else if (mode === 'intimacao') await intimacao();
  else if (mode === 'estado') await estado();
  else if (mode === 'limpar') await limpar();
  else throw new Error(`Modo desconhecido: ${mode}`);
} finally {
  await store.close();
}
