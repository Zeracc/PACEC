import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import {
  type LinkableCommunication,
  linkCommunicationsToCases,
} from './case-updates.js';
import type { JudicialStore } from './index.js';

// Persistência das comunicações do DJEN (comunica.pje.jus.br) por advogado.
// Não conhece o cliente HTTP (@pacec/djen-collector): o worker traduz o que
// coletou para os registros abaixo. Ver
// docs/entregas/005-juridico-intimacoes-djen.md.

export type DjenIdentity = {
  id: string;
  number: string;
  suffix: string;
  uf: string;
  baselineAt: string | null;
};

export type DjenSweepJob = {
  organizationId: string;
  userId: string;
  leaseToken: string;
  /** yyyy-mm-dd — último dia coberto por varredura completa. */
  coveredUntil: string | null;
  identities: DjenIdentity[];
};

export type DjenCommunicationRecord = {
  djenId: number;
  hash: string;
  tribunal: string;
  courtUnit: string;
  processNumber: string;
  communicationType: string;
  documentType: string | null;
  medium: 'diario' | 'edital' | 'desconhecido';
  /** yyyy-mm-dd */
  availableOn: string;
  content: string;
  link: string | null;
  active: boolean;
  cancellation: { reason: string; date: string | null } | null;
  recipients: unknown;
  lawyers: unknown;
  /** "123456N/MG" ou null quando a OAB não aparece na lista de advogados. */
  matchedOab: string | null;
};

export type DjenSweepOutcome = {
  /** yyyy-mm-dd — fim do período varrido por completo. */
  coveredUntil: string;
  /** Comunicações de identidades que já têm referência: novidade se inéditas. */
  regular: DjenCommunicationRecord[];
  /** Comunicações da primeira varredura de uma identidade: só referência. */
  baseline: DjenCommunicationRecord[];
  baselineIdentityIds: string[];
  staleTribunals: unknown[] | null;
  nextRunInMinutes: number;
};

const uniqueViolation = (error: unknown) =>
  (typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505') ||
  (error instanceof Error &&
    /duplicate key|unique constraint/i.test(error.message));

export const oabKey = (identity: {
  number: string;
  suffix: string;
  uf: string;
}) => `${identity.number}${identity.suffix}/${identity.uf}`;

export class JudicialDjenStore {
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

  private async audit(
    db: pg.PoolClient,
    org: string,
    actor: string | null,
    action: string,
    entityId: string,
  ) {
    await db.query(
      'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,$3,$4,$5)',
      [randomUUID(), org, actor, action, entityId],
    );
  }

  /** Usuários ativos do escritório com as OABs confirmadas e o estado da varredura. */
  async listLawyers(org: string) {
    return (
      await this.store.pool.query(
        `SELECT u.id, u.name, u.email, u.role,
           COALESCE((
             SELECT json_agg(json_build_object(
               'id', o.id, 'number', o.number, 'suffix', o.suffix, 'uf', o.uf,
               'confirmedAt', o.confirmed_at, 'baselineAt', o.baseline_at
             ) ORDER BY o.confirmed_at)
             FROM judicial.lawyer_oabs o
             WHERE o.organization_id=u."organizationId" AND o.user_id=u.id AND o.revoked_at IS NULL
           ), '[]'::json) AS oabs,
           s.next_run_at, s.last_started_at, s.last_success_at,
           s.covered_until::text AS covered_until, s.last_error_code, s.failures,
           s.stale_tribunals,
           (SELECT count(*) FROM judicial.djen_communications c
             WHERE c.organization_id=u."organizationId" AND c.user_id=u.id
               AND c.baseline=false AND c.acknowledged_at IS NULL)::int AS pending
         FROM "User" u
         LEFT JOIN judicial.djen_sweeps s
           ON s.organization_id=u."organizationId" AND s.user_id=u.id
         WHERE u."organizationId"=$1 AND u."isActive"=true
         ORDER BY u.name`,
        [org],
      )
    ).rows;
  }

  /**
   * Registra uma identidade de OAB confirmada pela equipe. A varredura do
   * advogado fica agendada para já; a primeira passada desta identidade cria
   * referência e não gera alerta.
   */
  async confirmOab(
    org: string,
    actor: string,
    userId: string,
    oab: { number: string; suffix: string; uf: string },
  ) {
    return this.transaction(async (db) => {
      const id = randomUUID();
      const created = await db
        .query(
          `INSERT INTO judicial.lawyer_oabs(id,organization_id,user_id,number,suffix,uf,confirmed_by)
           SELECT $1,$2,u.id,$4,$5,$6,$7 FROM "User" u
           WHERE u.id=$3 AND u."organizationId"=$2 AND u."isActive"=true
           RETURNING *`,
          [id, org, userId, oab.number, oab.suffix, oab.uf, actor],
        )
        .catch((error: unknown) => {
          // Mesma OAB já ativa para alguém do escritório: aceitar faria as
          // intimações de um aparecerem para o outro.
          if (uniqueViolation(error))
            throw new Error('DJEN_OAB_ALREADY_LINKED');
          throw error;
        });
      if (!created.rowCount) throw new Error('JUDICIAL_LAWYER_NOT_FOUND');
      await db.query(
        `INSERT INTO judicial.djen_sweeps(organization_id,user_id,next_run_at)
         VALUES($1,$2,now())
         ON CONFLICT (organization_id,user_id) DO UPDATE SET next_run_at=now()`,
        [org, userId],
      );
      await this.audit(db, org, actor, 'DJEN_OAB_CONFIRMED', id);
      return created.rows[0];
    });
  }

  async revokeOab(org: string, actor: string, oabId: string) {
    return this.transaction(async (db) => {
      const result = await db.query(
        'UPDATE judicial.lawyer_oabs SET revoked_at=COALESCE(revoked_at,now()) WHERE organization_id=$1 AND id=$2 RETURNING id',
        [org, oabId],
      );
      if (!result.rowCount) throw new Error('DJEN_OAB_NOT_FOUND');
      await this.audit(db, org, actor, 'DJEN_OAB_REVOKED', oabId);
    });
  }

  async requestSweep(org: string, actor: string, userId: string) {
    return this.transaction(async (db) => {
      const result = await db.query(
        `UPDATE judicial.djen_sweeps s SET next_run_at=now()
         WHERE s.organization_id=$1 AND s.user_id=$2
           AND EXISTS (SELECT 1 FROM judicial.lawyer_oabs o
             WHERE o.organization_id=s.organization_id AND o.user_id=s.user_id AND o.revoked_at IS NULL)`,
        [org, userId],
      );
      if (!result.rowCount) throw new Error('DJEN_SWEEP_NOT_AVAILABLE');
      await this.audit(db, org, actor, 'DJEN_SWEEP_REQUESTED', userId);
    });
  }

  async claimSweep(): Promise<DjenSweepJob | null> {
    return this.transaction(async (db) => {
      const due = await db.query(
        `SELECT s.organization_id, s.user_id, s.covered_until::text AS covered_until
         FROM judicial.djen_sweeps s
         JOIN "User" u ON u.id=s.user_id AND u."organizationId"=s.organization_id AND u."isActive"=true
         WHERE s.next_run_at<=now() AND (s.lease_until IS NULL OR s.lease_until<now())
           AND EXISTS (SELECT 1 FROM judicial.lawyer_oabs o
             WHERE o.organization_id=s.organization_id AND o.user_id=s.user_id AND o.revoked_at IS NULL)
         ORDER BY s.next_run_at
         FOR UPDATE OF s SKIP LOCKED LIMIT 1`,
      );
      const row = due.rows[0];
      if (!row) return null;
      const token = randomUUID();
      await db.query(
        `UPDATE judicial.djen_sweeps SET lease_token=$3, lease_until=now()+interval '60 seconds', last_started_at=now()
         WHERE organization_id=$1 AND user_id=$2`,
        [row.organization_id, row.user_id, token],
      );
      const identities = await db.query(
        `SELECT id, number, suffix, uf, baseline_at FROM judicial.lawyer_oabs
         WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL
         ORDER BY confirmed_at`,
        [row.organization_id, row.user_id],
      );
      return {
        organizationId: row.organization_id,
        userId: row.user_id,
        leaseToken: token,
        coveredUntil: row.covered_until ?? null,
        identities: identities.rows.map((i) => ({
          id: i.id,
          number: i.number,
          suffix: i.suffix,
          uf: i.uf,
          baselineAt: i.baseline_at ? String(i.baseline_at) : null,
        })),
      };
    });
  }

  async renewSweep(job: DjenSweepJob) {
    const result = await this.store.pool.query(
      `UPDATE judicial.djen_sweeps SET lease_until=now()+interval '60 seconds'
       WHERE organization_id=$1 AND user_id=$2 AND lease_token=$3 AND lease_until>now()`,
      [job.organizationId, job.userId, job.leaseToken],
    );
    return result.rowCount === 1;
  }

  /**
   * Grava o resultado de uma varredura completa. Só com lease vigente, e só
   * para identidades ainda ativas no momento da gravação (revogação durante a
   * coleta vale).
   */
  async completeSweep(job: DjenSweepJob, outcome: DjenSweepOutcome) {
    return this.transaction(async (db) => {
      const lease = await db.query(
        `SELECT 1 FROM judicial.djen_sweeps
         WHERE organization_id=$1 AND user_id=$2 AND lease_token=$3 AND lease_until>now()
         FOR UPDATE`,
        [job.organizationId, job.userId, job.leaseToken],
      );
      if (!lease.rowCount) throw new Error('LEASE_LOST');

      const active = await db.query(
        `SELECT o.id, o.number, o.suffix, o.uf FROM judicial.lawyer_oabs o
         JOIN "User" u ON u.id=o.user_id AND u."organizationId"=o.organization_id AND u."isActive"=true
         WHERE o.organization_id=$1 AND o.user_id=$2 AND o.revoked_at IS NULL`,
        [job.organizationId, job.userId],
      );
      const activeKeys = new Set(
        active.rows.map((row) =>
          oabKey({ number: row.number, suffix: row.suffix, uf: row.uf }),
        ),
      );
      const activeIds = new Set(active.rows.map((row) => String(row.id)));

      let inserted = 0;
      let baselineInserted = 0;
      const novelties: LinkableCommunication[] = [];
      if (activeKeys.size > 0) {
        const keep = (record: DjenCommunicationRecord) =>
          record.matchedOab === null || activeKeys.has(record.matchedOab);
        const regular = outcome.regular.filter(keep);
        const regularIds = new Set(regular.map((record) => record.djenId));
        for (const record of regular) {
          const id = await this.insertCommunication(db, job, record, false);
          if (!id) continue;
          inserted++;
          novelties.push({ ...record, id });
        }
        // Presente nos dois recortes = também é novidade para uma identidade
        // que já tinha referência; o recorte regular prevalece.
        for (const record of outcome.baseline.filter(
          (r) => keep(r) && !regularIds.has(r.djenId),
        ))
          if (await this.insertCommunication(db, job, record, true))
            baselineInserted++;
        for (const identityId of outcome.baselineIdentityIds.filter((id) =>
          activeIds.has(id),
        ))
          await db.query(
            'UPDATE judicial.lawyer_oabs SET baseline_at=now() WHERE organization_id=$1 AND id=$2 AND baseline_at IS NULL AND revoked_at IS NULL',
            [job.organizationId, identityId],
          );
      }

      // Novidade de processo cadastrado vira alerta do processo (e consulta ao
      // tribunal); o alerta geral abaixo conta só as demais, para a mesma
      // publicação não avisar duas vezes. Referência nunca é cruzada.
      const { links, unlinked } = await linkCommunicationsToCases(
        this.store,
        db,
        {
          organizationId: job.organizationId,
          userId: job.userId,
          communications: novelties,
        },
      );

      if (unlinked > 0) {
        await db.query(
          `INSERT INTO "Notification"(id,"organizationId","userId",type,"entityType","entityId",title,"createdAt")
           VALUES($1,$2,$3,'JUDICIAL_DJEN_COMMUNICATION','JUDICIAL_DJEN_LAWYER',$4,$5,now())`,
          [
            randomUUID(),
            job.organizationId,
            // "userId" é uuid e "entityId" é texto: o mesmo parâmetro nos dois
            // lugares não tem tipo dedutível no Postgres.
            job.userId,
            job.userId,
            unlinked === 1
              ? '1 nova comunicação no DJEN'
              : `${unlinked} novas comunicações no DJEN`,
          ],
        );
      }

      await db.query(
        `UPDATE judicial.djen_sweeps SET
           covered_until=GREATEST(COALESCE(covered_until,$3::date),$3::date),
           last_success_at=now(), failures=0, last_error_code=NULL,
           stale_tribunals=$4::jsonb,
           next_run_at=now()+($5::int * interval '1 minute'),
           lease_token=NULL, lease_until=NULL
         WHERE organization_id=$1 AND user_id=$2`,
        [
          job.organizationId,
          job.userId,
          outcome.coveredUntil,
          outcome.staleTribunals === null
            ? null
            : JSON.stringify(outcome.staleTribunals),
          outcome.nextRunInMinutes,
        ],
      );
      await this.audit(
        db,
        job.organizationId,
        null,
        'DJEN_SWEEP_COMPLETED',
        job.userId,
      );
      return {
        inserted,
        baselineInserted,
        canceled: activeKeys.size === 0,
        links,
      };
    });
  }

  /**
   * Falha não avança `covered_until`: a próxima varredura recobre o mesmo
   * período. Espera cresce com as falhas consecutivas, limitada ao intervalo
   * normal.
   */
  async failSweep(job: DjenSweepJob, code: string, intervalMinutes: number) {
    await this.store.pool.query(
      `UPDATE judicial.djen_sweeps SET
         failures=failures+1, last_error_code=$4,
         next_run_at=now()+(LEAST($5::int, 5 * (2 ^ LEAST(failures,6))::int) * interval '1 minute'),
         lease_token=NULL, lease_until=NULL
       WHERE organization_id=$1 AND user_id=$2 AND lease_token=$3`,
      [job.organizationId, job.userId, job.leaseToken, code, intervalMinutes],
    );
  }

  async listCommunications(
    org: string,
    filter: { userId?: string; pendingOnly?: boolean; limit?: number } = {},
  ) {
    return (
      await this.store.pool.query(
        `SELECT c.id, c.user_id, u.name AS lawyer_name, c.djen_id, c.tribunal,
           c.court_unit, c.process_number, c.communication_type, c.document_type,
           c.medium, c.available_on::text AS available_on, c.content, c.link,
           c.active, c.cancellation, c.recipients, c.matched_oab, c.baseline,
           c.first_seen_at, c.acknowledged_at, ack.name AS acknowledged_by_name,
           k.id AS case_id, k.title AS case_title, k.client_names
         FROM judicial.djen_communications c
         JOIN "User" u ON u.id=c.user_id AND u."organizationId"=c.organization_id
         LEFT JOIN "User" ack ON ack.id=c.acknowledged_by AND ack."organizationId"=c.organization_id
         -- Processo do escritório com o mesmo número CNJ: a decisão sobre a
         -- publicação fica na tela do processo.
         LEFT JOIN LATERAL (
           SELECT k.id, k.title,
             (SELECT string_agg(DISTINCT COALESCE(ct.name, g.client_name), ', ' ORDER BY COALESCE(ct.name, g.client_name))
              FROM judicial.grants g LEFT JOIN "Contact" ct ON ct.id=g.contact_id AND ct."organizationId"=g.organization_id
              WHERE g.case_id=k.id AND g.organization_id=k.organization_id AND g.revoked_at IS NULL) AS client_names
           FROM judicial.cases k
           WHERE k.organization_id=c.organization_id
             AND regexp_replace(k.process_number,'\\D','','g')=regexp_replace(c.process_number,'\\D','','g')
           LIMIT 1
         ) k ON true
         WHERE c.organization_id=$1
           AND ($2::uuid IS NULL OR c.user_id=$2::uuid)
           AND (NOT $3::boolean OR (c.baseline=false AND c.acknowledged_at IS NULL))
         ORDER BY c.available_on DESC, c.djen_id DESC
         LIMIT $4`,
        [
          org,
          filter.userId ?? null,
          filter.pendingOnly ?? false,
          Math.min(Math.max(filter.limit ?? 200, 1), 500),
        ],
      )
    ).rows;
  }

  /**
   * Processos citados nas comunicações do advogado (inclusive as anteriores
   * ao vínculo e as de OAB já desvinculada), agrupados pelos dígitos do número
   * CNJ, com o processo do escritório quando já cadastrado. Só lê: cadastrar
   * o processo continua exigindo cliente e vínculo aprovados.
   */
  async listLawyerProcesses(org: string, userId: string) {
    return (
      await this.store.pool.query(
        `WITH p AS (
           SELECT regexp_replace(c.process_number,'\\D','','g') AS digits,
             (array_agg(c.process_number ORDER BY c.available_on DESC, c.djen_id DESC))[1] AS process_number,
             array_agg(DISTINCT c.tribunal) AS tribunals,
             count(*)::int AS communications,
             (count(*) FILTER (WHERE c.baseline=false AND c.acknowledged_at IS NULL))::int AS pending,
             max(c.available_on)::text AS last_available_on
           FROM judicial.djen_communications c
           WHERE c.organization_id=$1 AND c.user_id=$2
             AND regexp_replace(c.process_number,'\\D','','g')<>''
           GROUP BY 1
         )
         SELECT p.*, k.id AS case_id, k.title AS case_title, k.client_names
         FROM p
         LEFT JOIN LATERAL (
           SELECT k.id, k.title,
             (SELECT string_agg(DISTINCT COALESCE(ct.name, g.client_name), ', ' ORDER BY COALESCE(ct.name, g.client_name))
              FROM judicial.grants g LEFT JOIN "Contact" ct ON ct.id=g.contact_id AND ct."organizationId"=g.organization_id
              WHERE g.case_id=k.id AND g.organization_id=k.organization_id AND g.revoked_at IS NULL) AS client_names
           FROM judicial.cases k
           WHERE k.organization_id=$1
             AND regexp_replace(k.process_number,'\\D','','g')=p.digits
           LIMIT 1
         ) k ON true
         ORDER BY p.last_available_on DESC, p.digits
         LIMIT 500`,
        [org, userId],
      )
    ).rows;
  }

  /**
   * `onlyForUserId` restringe a ciência às comunicações do próprio advogado
   * (usuário sem papel de gestão).
   */
  async acknowledge(
    org: string,
    actor: string,
    communicationId: string,
    onlyForUserId?: string,
  ) {
    return this.transaction(async (db) => {
      const result = await db.query(
        `UPDATE judicial.djen_communications
         SET acknowledged_at=COALESCE(acknowledged_at,now()), acknowledged_by=COALESCE(acknowledged_by,$3::uuid)
         WHERE organization_id=$1 AND id=$2 AND ($4::uuid IS NULL OR user_id=$4::uuid)
         RETURNING id`,
        [org, communicationId, actor, onlyForUserId ?? null],
      );
      if (!result.rowCount) throw new Error('DJEN_COMMUNICATION_NOT_FOUND');
      await this.audit(
        db,
        org,
        actor,
        'DJEN_COMMUNICATION_ACKNOWLEDGED',
        communicationId,
      );
    });
  }

  private async insertCommunication(
    db: pg.PoolClient,
    job: DjenSweepJob,
    record: DjenCommunicationRecord,
    baseline: boolean,
  ) {
    const result = await db.query(
      `INSERT INTO judicial.djen_communications(
         id,organization_id,user_id,djen_id,djen_hash,tribunal,court_unit,process_number,
         communication_type,document_type,medium,available_on,content,link,active,
         cancellation,recipients,lawyers,matched_oab,baseline)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::date,$13,$14,$15,$16::jsonb,$17::jsonb,$18::jsonb,$19,$20)
       ON CONFLICT (organization_id,user_id,djen_id) DO NOTHING
       RETURNING id`,
      [
        randomUUID(),
        job.organizationId,
        job.userId,
        record.djenId,
        record.hash,
        record.tribunal,
        record.courtUnit,
        record.processNumber,
        record.communicationType,
        record.documentType,
        record.medium,
        record.availableOn,
        record.content,
        record.link,
        record.active,
        record.cancellation === null
          ? null
          : JSON.stringify(record.cancellation),
        JSON.stringify(record.recipients ?? []),
        JSON.stringify(record.lawyers ?? []),
        record.matchedOab,
        baseline,
      ],
    );
    return result.rowCount === 1 ? String(result.rows[0].id) : null;
  }
}
