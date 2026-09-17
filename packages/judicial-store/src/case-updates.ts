import { randomUUID } from 'node:crypto';

import {
  CASE_UPDATE_ACTION,
  CASE_UPDATE_NOTICE_MENU,
  classifyJudicialPublication,
  formatCaseUpdateDraft,
  formatCaseUpdateHeadline,
  formatCaseUpdateNotice,
} from '@pacec/judicial';
import type pg from 'pg';

import type { JudicialStore } from './index.js';

// Intimação do DJEN ligada a processo cadastrado pelo escritório e aviso ao
// cliente aprovado pelo advogado. Ver
// docs/entregas/006-juridico-intimacao-processo.md.
//
// O vínculo é pelo número CNJ (só dígitos) dentro do mesmo escritório. Uma
// comunicação de processo alheio nunca chega aqui; a que chega sem a OAB na
// lista de advogados (matched_oab NULL) exige conferência antes do aviso.

export type CaseIntimationLink = {
  caseId: string;
  communicationId: string;
  djenId: number;
  /**
   * REQUESTED: consulta ao tribunal na fila (ou já pedida por esta intimação).
   * ALREADY_PENDING: havia outra consulta do processo em andamento.
   * NO_ACTIVE_GRANT: processo sem contato autorizado; consulta não é possível.
   */
  query: 'REQUESTED' | 'ALREADY_PENDING' | 'NO_ACTIVE_GRANT';
  notified: number;
};

export type LinkableCommunication = {
  id: string;
  djenId: number;
  processNumber: string;
  matchedOab: string | null;
  communicationType: string;
  documentType: string | null;
  medium: 'diario' | 'edital' | 'desconhecido';
};

const digits = (value: string) => value.replace(/\D/g, '');

/** Chave idempotente da consulta disparada pela intimação. */
export const caseIntimationQueryKey = (
  djenId: number | string,
  caseId: string,
) => `djen:${djenId}:${caseId}`;

/**
 * Roda na mesma transação que grava as comunicações novas (não referência).
 * Só enfileira a consulta — a navegação no tribunal acontece depois, no
 * worker, sem transação aberta.
 */
export async function linkCommunicationsToCases(
  store: JudicialStore,
  db: pg.PoolClient,
  input: {
    organizationId: string;
    userId: string;
    communications: LinkableCommunication[];
  },
) {
  const links: CaseIntimationLink[] = [];
  let unlinked = 0;
  for (const communication of input.communications) {
    // Número CNJ tem 20 dígitos; qualquer outra coisa não identifica processo.
    if (digits(communication.processNumber).length !== 20) {
      unlinked++;
      continue;
    }
    const cases = await db.query<{
      id: string;
      process_number: string;
      assigned_lawyer_id: string | null;
      client_names: string | null;
    }>(
      `SELECT k.id, k.process_number, lawyer.id AS assigned_lawyer_id, clients.client_names
       FROM judicial.cases k
       LEFT JOIN "User" lawyer ON lawyer.id=k.assigned_lawyer_id
         AND lawyer."organizationId"=k.organization_id AND lawyer."isActive"=true
       LEFT JOIN LATERAL (
         SELECT string_agg(DISTINCT COALESCE(ct.name, g.client_name), ', ' ORDER BY COALESCE(ct.name, g.client_name)) AS client_names
         FROM judicial.grants g LEFT JOIN "Contact" ct ON ct.id=g.contact_id AND ct."organizationId"=g.organization_id
         WHERE g.case_id=k.id AND g.organization_id=k.organization_id AND g.revoked_at IS NULL
       ) clients ON true
       WHERE k.organization_id=$1 AND regexp_replace(k.process_number,'\\D','','g')=$2`,
      [input.organizationId, digits(communication.processNumber)],
    );
    if (!cases.rowCount) {
      unlinked++;
      continue;
    }
    // Outro advogado do escritório já trouxe a mesma publicação: o processo
    // e o responsável já foram avisados.
    const known = await db.query(
      `SELECT 1 FROM judicial.djen_communications
       WHERE organization_id=$1 AND djen_id=$2 AND id<>$3 LIMIT 1`,
      [input.organizationId, communication.djenId, communication.id],
    );
    const firstInOffice = !known.rowCount;
    const { kind } = classifyJudicialPublication(communication);
    for (const found of cases.rows) {
      const query = await requestCaseQuery(store, db, {
        organizationId: input.organizationId,
        caseId: found.id,
        djenId: communication.djenId,
      });
      const recipients = new Set([input.userId]);
      if (firstInOffice && found.assigned_lawyer_id)
        recipients.add(found.assigned_lawyer_id);
      if (!firstInOffice && found.assigned_lawyer_id === input.userId)
        recipients.clear();
      const title =
        formatCaseUpdateHeadline({
          kind,
          clientNames: found.client_names,
          processNumber: found.process_number,
        }) + (communication.matchedOab ? '' : ' Conferir destinatário.');
      for (const userId of recipients)
        await db.query(
          `INSERT INTO "Notification"(id,"organizationId","userId",type,"entityType","entityId",title,"createdAt")
           VALUES($1,$2,$3,'JUDICIAL_CASE_INTIMATION','JUDICIAL_CASE',$4,$5,now())`,
          [randomUUID(), input.organizationId, userId, found.id, title],
        );
      await db.query(
        'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,NULL,$3,$4)',
        [
          randomUUID(),
          input.organizationId,
          'CASE_INTIMATION_LINKED',
          communication.id,
        ],
      );
      links.push({
        caseId: found.id,
        communicationId: communication.id,
        djenId: communication.djenId,
        query,
        notified: recipients.size,
      });
    }
  }
  return { links, unlinked };
}

async function requestCaseQuery(
  store: JudicialStore,
  db: pg.PoolClient,
  input: { organizationId: string; caseId: string; djenId: number },
): Promise<CaseIntimationLink['query']> {
  // A consulta pertence a um vínculo aprovado; o mais antigo ainda válido.
  // Cliente sem WhatsApp também conta: consultar não envia nada.
  const grant = await db.query<{ id: string }>(
    `SELECT g.id FROM judicial.grants g
     LEFT JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id
     WHERE g.organization_id=$1 AND g.case_id=$2 AND g.revoked_at IS NULL
       AND (g.contact_id IS NULL OR (c.phone=g.verified_phone AND c."optedOutAt" IS NULL))
     ORDER BY g.approved_at, g.id LIMIT 1`,
    [input.organizationId, input.caseId],
  );
  if (!grant.rowCount) return 'NO_ACTIVE_GRANT';
  await db.query('SAVEPOINT case_intimation_query');
  try {
    await store.requestUsing(
      db,
      input.organizationId,
      null,
      grant.rows[0]!.id,
      caseIntimationQueryKey(input.djenId, input.caseId),
    );
    await db.query('RELEASE SAVEPOINT case_intimation_query');
    return 'REQUESTED';
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT case_intimation_query');
    await db.query('RELEASE SAVEPOINT case_intimation_query');
    if (!(error instanceof Error)) throw error;
    if (error.message === 'QUERY_ALREADY_PENDING') return 'ALREADY_PENDING';
    if (error.message === 'JUDICIAL_ACCESS_DENIED') return 'NO_ACTIVE_GRANT';
    // Mesma intimação já pediu consulta por outro vínculo.
    if (error.message === 'IDEMPOTENCY_CONFLICT') return 'REQUESTED';
    throw error;
  }
}

type IntimationRow = {
  djen_id: string;
  communication_id: string;
  communication_ids: string[];
  tribunal: string;
  court_unit: string;
  process_number: string;
  communication_type: string;
  document_type: string | null;
  medium: 'diario' | 'edital' | 'desconhecido';
  available_on: string;
  content: string;
  link: string | null;
  active: boolean;
  matched: boolean;
  baseline: boolean;
  pending: boolean;
  lawyer_names: string;
  acknowledged_at: string | null;
  acknowledged_by_name: string | null;
  client_names: string | null;
  query_status: string | null;
  query_error_code: string | null;
  query_baseline: boolean | null;
  added_movements: { occurredAt: string; description: string }[] | null;
  notice_id: string | null;
  notice_status: string | null;
  notice_failure_code: string | null;
  notice_created_at: string | null;
  notice_contact_name: string | null;
  notice_approved_by_name: string | null;
  notice_summary: string | null;
  summary_released_at: string | null;
  summary_status: string | null;
};

export class JudicialCaseUpdateStore {
  constructor(private readonly store: JudicialStore) {}

  private async transaction<T>(fn: (db: pg.PoolClient) => Promise<T>) {
    const db = await this.store.pool.connect();
    try {
      await db.query('BEGIN');
      const result = await fn(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }

  /**
   * Intimações novas (não referência) do processo, uma por publicação mesmo
   * quando mais de um advogado do escritório a recebeu, com a consulta ao
   * tribunal que ela disparou, o rascunho e o aviso já aprovado.
   */
  async listForCase(org: string, caseId: string) {
    const rows = (
      await this.store.pool.query<IntimationRow>(
        `WITH k AS (
           SELECT id, process_number FROM judicial.cases WHERE organization_id=$1 AND id=$2
         ), grouped AS (
           SELECT c.djen_id::text AS djen_id,
             (array_agg(c.id ORDER BY c.first_seen_at, c.id))[1] AS communication_id,
             array_agg(c.id) AS communication_ids,
             max(c.tribunal) AS tribunal, max(c.court_unit) AS court_unit,
             max(c.process_number) AS process_number,
             max(c.communication_type) AS communication_type, max(c.document_type) AS document_type,
             max(c.medium) AS medium, max(c.available_on)::text AS available_on,
             max(c.content) AS content, max(c.link) AS link, bool_and(c.active) AS active,
             bool_or(c.matched_oab IS NOT NULL) AS matched,
             bool_and(c.baseline) AS baseline,
             bool_or(NOT c.baseline AND c.acknowledged_at IS NULL) AS pending,
             string_agg(DISTINCT u.name, ', ') AS lawyer_names,
             max(c.acknowledged_at) AS acknowledged_at,
             (array_agg(ack.name ORDER BY c.acknowledged_at DESC NULLS LAST))[1] AS acknowledged_by_name,
             min(c.first_seen_at) AS first_seen_at
           FROM judicial.djen_communications c
           JOIN k ON regexp_replace(c.process_number,'\\D','','g')=regexp_replace(k.process_number,'\\D','','g')
           JOIN "User" u ON u.id=c.user_id AND u."organizationId"=c.organization_id
           LEFT JOIN "User" ack ON ack.id=c.acknowledged_by AND ack."organizationId"=c.organization_id
           WHERE c.organization_id=$1
           GROUP BY c.djen_id
         )
         SELECT g.*, clients.client_names,
           q.status AS query_status, q.error_code AS query_error_code,
           (s.comparison->>'baseline')::boolean AS query_baseline,
           s.comparison->'addedMovements' AS added_movements,
           n.id AS notice_id, n.status AS notice_status, n.failure_code AS notice_failure_code,
           n.created_at AS notice_created_at, n.contact_name AS notice_contact_name,
           n.approved_by_name AS notice_approved_by_name, n.summary AS notice_summary,
           n.summary_released_at, n.summary_status
         FROM grouped g
         LEFT JOIN LATERAL (
           SELECT string_agg(DISTINCT COALESCE(ct.name, gr.client_name), ', ' ORDER BY COALESCE(ct.name, gr.client_name)) AS client_names
           FROM judicial.grants gr LEFT JOIN "Contact" ct ON ct.id=gr.contact_id AND ct."organizationId"=gr.organization_id
           WHERE gr.organization_id=$1 AND gr.case_id=$2 AND gr.revoked_at IS NULL
         ) clients ON true
         LEFT JOIN judicial.queries q ON q.organization_id=$1 AND q.case_id=$2
           AND q.request_key='djen:' || g.djen_id || ':' || $2::text
         LEFT JOIN judicial.snapshots s ON s.query_id=q.id AND s.organization_id=q.organization_id
         LEFT JOIN LATERAL (
           SELECT d.id, d.status, d.failure_code, d.created_at, d.summary, d.summary_released_at,
             ct.name AS contact_name, ap.name AS approved_by_name,
             (SELECT sd.status FROM judicial.deliveries sd
               WHERE sd.organization_id=d.organization_id AND sd.kind='CASE_UPDATE_SUMMARY'
                 AND sd.communication_id=d.communication_id AND sd.grant_id=d.grant_id
               ORDER BY sd.created_at DESC LIMIT 1) AS summary_status
           FROM judicial.deliveries d
           JOIN judicial.grants gr ON gr.id=d.grant_id AND gr.organization_id=d.organization_id
           JOIN "Contact" ct ON ct.id=gr.contact_id AND ct."organizationId"=gr.organization_id
           LEFT JOIN "User" ap ON ap.id=d.approved_by
           WHERE d.organization_id=$1 AND d.case_id=$2 AND d.kind='CASE_UPDATE_NOTICE'
             AND d.communication_id=ANY(g.communication_ids)
           ORDER BY d.created_at DESC LIMIT 1
         ) n ON true
         WHERE NOT g.baseline
         ORDER BY g.pending DESC, g.available_on DESC, g.djen_id DESC`,
        [org, caseId],
      )
    ).rows;
    return rows.map((row) => {
      const { kind, movement } = classifyJudicialPublication({
        communicationType: row.communication_type,
        documentType: row.document_type,
        medium: row.medium,
      });
      return {
        ...row,
        headline: formatCaseUpdateHeadline({
          kind,
          clientNames: row.client_names,
          processNumber: row.process_number,
        }),
        movement,
        action: CASE_UPDATE_ACTION,
        draft: formatCaseUpdateDraft({
          communicationType: row.communication_type,
          documentType: row.document_type,
          medium: row.medium,
          processNumber: row.process_number,
          availableOn: row.available_on,
          tribunal: row.tribunal,
          courtUnit: row.court_unit,
        }),
      };
    });
  }

  /**
   * Linhas da mesma publicação ligadas ao processo, com trava no processo.
   * `onlyForUserId`: quem não é gestor só decide intimação que recebeu pela
   * própria OAB ou de processo do qual é o responsável.
   */
  private async publication(
    db: pg.PoolClient,
    org: string,
    caseId: string,
    djenId: string,
    onlyForUserId?: string,
  ) {
    const found = await db.query<{
      process_number: string;
      assigned_lawyer_id: string | null;
    }>(
      'SELECT process_number, assigned_lawyer_id FROM judicial.cases WHERE organization_id=$1 AND id=$2 FOR UPDATE',
      [org, caseId],
    );
    const record = found.rows[0];
    if (!record) throw new Error('CASE_INTIMATION_NOT_FOUND');
    const rows = await db.query<{
      id: string;
      user_id: string;
      matched_oab: string | null;
      baseline: boolean;
    }>(
      `SELECT id, user_id, matched_oab, baseline FROM judicial.djen_communications
       WHERE organization_id=$1 AND djen_id=$2::bigint
         AND regexp_replace(process_number,'\\D','','g')=$3
       ORDER BY first_seen_at, id FOR UPDATE`,
      [org, djenId, digits(record.process_number)],
    );
    if (!rows.rowCount) throw new Error('CASE_INTIMATION_NOT_FOUND');
    if (
      onlyForUserId &&
      record.assigned_lawyer_id !== onlyForUserId &&
      !rows.rows.some((row) => row.user_id === onlyForUserId)
    )
      throw new Error('CASE_INTIMATION_FORBIDDEN');
    return { record, rows: rows.rows };
  }

  private async acknowledgeAll(
    db: pg.PoolClient,
    org: string,
    actor: string,
    ids: string[],
  ) {
    await db.query(
      `UPDATE judicial.djen_communications
       SET acknowledged_at=COALESCE(acknowledged_at,now()), acknowledged_by=COALESCE(acknowledged_by,$3::uuid)
       WHERE organization_id=$1 AND id=ANY($2::uuid[])`,
      [org, ids, actor],
    );
  }

  /** "Não comunicar": registra a ciência da publicação, sem mensagem ao cliente. */
  async dismiss(
    org: string,
    actor: string,
    caseId: string,
    djenId: string,
    onlyForUserId?: string,
  ) {
    return this.transaction(async (db) => {
      const { rows } = await this.publication(
        db,
        org,
        caseId,
        djenId,
        onlyForUserId,
      );
      await this.acknowledgeAll(
        db,
        org,
        actor,
        rows.map((row) => row.id),
      );
      await db.query(
        'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,$3,$4,$5)',
        [randomUUID(), org, actor, 'CASE_INTIMATION_DISMISSED', rows[0]!.id],
      );
    });
  }

  /**
   * Aprova o aviso ao cliente. Grava só o aviso curto e guarda o resumo
   * revisado; o resumo sai quando o cliente responde VER. O vínculo e o
   * opt-out são conferidos aqui e de novo imediatamente antes de cada envio.
   */
  async approveNotice(
    org: string,
    actor: string,
    input: {
      caseId: string;
      djenId: string;
      grantId: string;
      summary: string;
      instanceId: string;
      recipientConfirmed: boolean;
      onlyForUserId?: string;
    },
  ) {
    const summary = input.summary.trim();
    if (!summary) throw new Error('CASE_UPDATE_SUMMARY_REQUIRED');
    return this.transaction(async (db) => {
      const { record, rows } = await this.publication(
        db,
        org,
        input.caseId,
        input.djenId,
        input.onlyForUserId,
      );
      if (rows.every((row) => row.baseline))
        throw new Error('CASE_INTIMATION_BASELINE');
      if (
        rows.every((row) => row.matched_oab === null) &&
        !input.recipientConfirmed
      )
        throw new Error('CASE_INTIMATION_RECIPIENT_UNCONFIRMED');
      const grant = await db.query<{ id: string; verified_phone: string }>(
        `SELECT g.id, g.verified_phone FROM judicial.grants g
         JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id
         WHERE g.organization_id=$1 AND g.id=$2 AND g.case_id=$3 AND g.revoked_at IS NULL
           AND c.phone=g.verified_phone AND c."optedOutAt" IS NULL
         FOR UPDATE OF g,c`,
        [org, input.grantId, input.caseId],
      );
      if (!grant.rowCount) throw new Error('JUDICIAL_ACCESS_DENIED');
      const communicationId = rows[0]!.id;
      const id = randomUUID();
      await db
        .query(
          `INSERT INTO judicial.deliveries(
             id,organization_id,inbound_id,instance_id,phone,grant_id,message,interactive,
             kind,case_id,communication_id,approved_by,summary)
           VALUES($1,$2,NULL,$3,$4,$5,$6,$7,'CASE_UPDATE_NOTICE',$8,$9,$10,$11)`,
          [
            id,
            org,
            input.instanceId,
            grant.rows[0]!.verified_phone,
            input.grantId,
            formatCaseUpdateNotice(record.process_number),
            JSON.stringify(CASE_UPDATE_NOTICE_MENU),
            input.caseId,
            communicationId,
            actor,
            summary,
          ],
        )
        .catch((error: unknown) => {
          const code = (error as { code?: unknown } | null)?.code;
          if (
            code === '23505' ||
            (error instanceof Error &&
              /duplicate key|unique/i.test(error.message))
          )
            throw new Error('CASE_UPDATE_NOTICE_ALREADY_SENT');
          throw error;
        });
      await this.acknowledgeAll(
        db,
        org,
        actor,
        rows.map((row) => row.id),
      );
      await db.query(
        'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,$3,$4,$5)',
        [randomUUID(), org, actor, 'CASE_UPDATE_NOTICE_APPROVED', id],
      );
      return { deliveryId: id };
    });
  }
}
