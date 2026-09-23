import { randomUUID } from 'node:crypto';

import {
  compareSnapshots,
  type JudicialCaseTribunal,
  type JudicialSnapshot,
} from '@pacec/judicial';
import pg from 'pg';

import { marcarContatoComoCliente } from './funil.js';

export type QueryJob = {
  id: string;
  organization_id: string;
  case_id: string;
  grant_id: string;
  /** Chave idempotente do pedido; indica a origem (djen:, whatsapp: ou uuid). */
  request_key?: string;
  lease_token: string;
  attempts: number;
  process_number: string;
  tribunal: JudicialCaseTribunal;
};
type Db = pg.Pool | pg.PoolClient;
/** Cliente sem WhatsApp: nome e CPF/RG já normalizados. */
export type ClientWithoutPhone = {
  name: string;
  documentType: 'CPF' | 'RG';
  document: string;
};

const uniqueViolation = (error: unknown) =>
  (typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505') ||
  (error instanceof Error &&
    /duplicate key|unique constraint/i.test(error.message));
// O número CNJ é único por escritório. Sem separar esse conflito dos demais,
// o cadastro respondia a mesma frase genérica de "consulta já existente" —
// quem cadastrava não descobria que o processo já está lá e que só falta
// autorizar o contato na tela do processo.
const asCaseConflict = (error: unknown): never => {
  if (uniqueViolation(error))
    throw new Error('JUDICIAL_CASE_ALREADY_REGISTERED');
  throw error;
};

export type JudicialWhatsAppInstance = {
  organizationId: string;
  provider: 'UAZAPI' | 'META_CLOUD';
  externalInstanceId: string;
  accessTokenEncrypted: string | null;
  webhookSecretHash: string | null;
  uazapiBaseUrl: string | null;
  metaWabaId: string | null;
  metaApiVersion: string | null;
  metaJudicialTemplateName: string | null;
  metaJudicialTemplateLanguage: string | null;
};

export class JudicialStore {
  readonly pool: pg.Pool;
  constructor(url: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 5 });
  }
  async close() {
    await this.pool.end();
  }
  async findActiveWhatsAppInstance(
    provider: 'UAZAPI' | 'META_CLOUD',
    externalInstanceId: string,
  ): Promise<JudicialWhatsAppInstance | null> {
    const result = await this.pool.query<JudicialWhatsAppInstance>(
      `SELECT
         "organizationId",provider,"externalInstanceId","accessTokenEncrypted",
         "webhookSecretHash","uazapiBaseUrl","metaWabaId","metaApiVersion",
         "metaJudicialTemplateName","metaJudicialTemplateLanguage"
       FROM "WhatsAppInstance"
       WHERE provider=$1 AND "externalInstanceId"=$2 AND "isActive"=true
         AND "accessTokenEncrypted" IS NOT NULL
       LIMIT 1`,
      [provider, externalInstanceId],
    );
    return result.rows[0] ?? null;
  }
  async listActiveWhatsAppInstances(): Promise<JudicialWhatsAppInstance[]> {
    return (
      await this.pool.query<JudicialWhatsAppInstance>(
        `SELECT
           "organizationId",provider,"externalInstanceId","accessTokenEncrypted",
           "webhookSecretHash","uazapiBaseUrl","metaWabaId","metaApiVersion",
           "metaJudicialTemplateName","metaJudicialTemplateLanguage"
         FROM "WhatsAppInstance"
         WHERE provider IN ('UAZAPI','META_CLOUD') AND "isActive"=true
           AND "accessTokenEncrypted" IS NOT NULL
         ORDER BY "organizationId","createdAt"`,
      )
    ).rows;
  }
  async findActiveWhatsAppInstanceForOrganization(
    organizationId: string,
  ): Promise<JudicialWhatsAppInstance | null> {
    const result = await this.pool.query<JudicialWhatsAppInstance>(
      `SELECT
         "organizationId",provider,"externalInstanceId","accessTokenEncrypted",
         "webhookSecretHash","uazapiBaseUrl","metaWabaId","metaApiVersion",
         "metaJudicialTemplateName","metaJudicialTemplateLanguage"
       FROM "WhatsAppInstance"
       WHERE "organizationId"=$1 AND provider IN ('UAZAPI','META_CLOUD')
         AND "isActive"=true AND "accessTokenEncrypted" IS NOT NULL
       ORDER BY "createdAt" LIMIT 1`,
      [organizationId],
    );
    return result.rows[0] ?? null;
  }
  private async transaction<T>(operation: (db: pg.PoolClient) => Promise<T>) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const result = await operation(db);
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
    db: Db,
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
  async listCases(org: string) {
    return (
      await this.pool.query(
        // client_names agrega os contatos com acesso ativo (grant não
        // revogado) — um processo pode ter mais de um autorizado (ex. co
        // partes), então a coluna "Cliente" da lista mostra todos.
        'SELECT c.*, u.name AS lawyer_name, clients.client_names FROM judicial.cases c ' +
          'LEFT JOIN "User" u ON u.id=c.assigned_lawyer_id ' +
          'LEFT JOIN LATERAL (' +
          "SELECT string_agg(DISTINCT COALESCE(ct.name, g.client_name), ', ' ORDER BY COALESCE(ct.name, g.client_name)) AS client_names " +
          'FROM judicial.grants g LEFT JOIN "Contact" ct ON ct.id=g.contact_id AND ct."organizationId"=g.organization_id ' +
          'WHERE g.case_id=c.id AND g.organization_id=c.organization_id AND g.revoked_at IS NULL' +
          ') clients ON true ' +
          'WHERE c.organization_id=$1 ORDER BY c.created_at DESC',
        [org],
      )
    ).rows;
  }
  // null desvincula — o processo continua existindo sem responsável (ex.
  // advogado saiu do escritório), nunca é obrigatório ter um.
  async assignLawyer(
    org: string,
    actor: string,
    caseId: string,
    lawyerId: string | null,
  ) {
    return this.transaction(async (db) => {
      const result = await db.query(
        'UPDATE judicial.cases SET assigned_lawyer_id=$3 WHERE organization_id=$1 AND id=$2 RETURNING *',
        [org, caseId, lawyerId],
      );
      if (!result.rowCount) throw new Error('JUDICIAL_CASE_NOT_FOUND');
      await this.audit(
        db,
        org,
        actor,
        lawyerId ? 'LAWYER_ASSIGNED' : 'LAWYER_UNASSIGNED',
        caseId,
      );
      return result.rows[0];
    });
  }
  async listContacts(org: string) {
    return (
      await this.pool.query(
        'SELECT id,name,phone FROM "Contact" WHERE "organizationId"=$1 AND "optedOutAt" IS NULL ORDER BY name LIMIT 200',
        [org],
      )
    ).rows;
  }
  /**
   * Processos que cada contato já pode acompanhar. A tela Clientes usa isso
   * para dizer o que existe: antes, o botão oferecia "Cadastrar processo"
   * mesmo para quem acabara de ser vinculado a um (lista de melhorias do
   * responsável, 23/09/2026).
   */
  async listContactCases(org: string) {
    return (
      await this.pool.query<{
        contactId: string;
        caseId: string;
        processNumber: string;
        title: string;
      }>(
        `SELECT g.contact_id AS "contactId", k.id AS "caseId",
                k.process_number AS "processNumber", k.title
         FROM judicial.grants g
         JOIN judicial.cases k ON k.id=g.case_id AND k.organization_id=g.organization_id
         WHERE g.organization_id=$1 AND g.revoked_at IS NULL AND g.contact_id IS NOT NULL
         ORDER BY k.process_number`,
        [org],
      )
    ).rows;
  }
  async createCase(org: string, actor: string, number: string, title: string) {
    return this.transaction(async (db) => {
      const id = randomUUID();
      const result = await db
        .query(
          'INSERT INTO judicial.cases(id,organization_id,process_number,title) VALUES($1,$2,$3,$4) RETURNING *',
          [id, org, number, title],
        )
        .catch(asCaseConflict);
      await this.audit(db, org, actor, 'CASE_CREATED', id);
      return result.rows[0];
    });
  }
  // Cadastra o processo E aprova o acesso do contato num único commit —
  // usado pelo atalho "cadastrar processo jurídico" a partir de um lead já
  // existente do CRM (Lead.contactId já aponta pra essa mesma tabela
  // "Contact"). Evita a janela de inconsistência de criar o caso e depois
  // aprovar o grant como duas chamadas HTTP separadas (a segunda podendo
  // falhar sozinha e deixar um processo cadastrado sem ninguém autorizado).
  async createCaseWithGrant(
    org: string,
    actor: string,
    number: string,
    title: string,
    contactId: string,
  ) {
    return this.transaction(async (db) => {
      const caseId = randomUUID();
      const created = await db
        .query(
          'INSERT INTO judicial.cases(id,organization_id,process_number,title) VALUES($1,$2,$3,$4) RETURNING *',
          [caseId, org, number, title],
        )
        .catch(asCaseConflict);
      await this.audit(db, org, actor, 'CASE_CREATED', caseId);
      const grantId = randomUUID();
      const grant = await db.query(
        'INSERT INTO judicial.grants(id,organization_id,case_id,contact_id,verified_phone,approved_by) SELECT $1,$2,$3,c.id,c.phone,$4 FROM "Contact" c WHERE c."organizationId"=$2 AND c.id=$5 AND c."optedOutAt" IS NULL RETURNING *',
        [grantId, org, caseId, actor, contactId],
      );
      if (!grant.rowCount) throw new Error('JUDICIAL_ACCESS_DENIED');
      await this.audit(db, org, actor, 'GRANT_APPROVED', grantId);
      await marcarContatoComoCliente(db, org, contactId);
      return { case: created.rows[0], grant: grant.rows[0] };
    });
  }
  // Cliente sem WhatsApp (entrega 010): o processo nasce com o vínculo por
  // CPF ou RG, só para a equipe consultar o tribunal. Sem telefone não há
  // aviso, resumo nem resposta — todo envio exige o contato com o número
  // verificado. O documento chega normalizado por quem chamou.
  async createCaseWithClientDocument(
    org: string,
    actor: string,
    number: string,
    title: string,
    client: ClientWithoutPhone,
  ) {
    return this.transaction(async (db) => {
      const caseId = randomUUID();
      const created = await db
        .query(
          'INSERT INTO judicial.cases(id,organization_id,process_number,title) VALUES($1,$2,$3,$4) RETURNING *',
          [caseId, org, number, title],
        )
        .catch(asCaseConflict);
      await this.audit(db, org, actor, 'CASE_CREATED', caseId);
      const grant = await this.insertDocumentGrant(
        db,
        org,
        actor,
        caseId,
        client,
      );
      return { case: created.rows[0], grant };
    });
  }
  async approveClientDocument(
    org: string,
    actor: string,
    caseId: string,
    client: ClientWithoutPhone,
  ) {
    return this.transaction(async (db) => {
      const record = await db.query(
        'SELECT id FROM judicial.cases WHERE organization_id=$1 AND id=$2',
        [org, caseId],
      );
      if (!record.rowCount) throw new Error('JUDICIAL_CASE_NOT_FOUND');
      return this.insertDocumentGrant(db, org, actor, caseId, client);
    });
  }
  private async insertDocumentGrant(
    db: pg.PoolClient,
    org: string,
    actor: string,
    caseId: string,
    client: ClientWithoutPhone,
  ) {
    const id = randomUUID();
    const result = await db
      .query(
        'INSERT INTO judicial.grants(id,organization_id,case_id,contact_id,verified_phone,approved_by,client_name,client_document_type,client_document) VALUES($1,$2,$3,NULL,NULL,$4,$5,$6,$7) RETURNING *',
        [
          id,
          org,
          caseId,
          actor,
          client.name,
          client.documentType,
          client.document,
        ],
      )
      .catch((error: unknown) => {
        if (uniqueViolation(error))
          throw new Error('JUDICIAL_CLIENT_ALREADY_AUTHORIZED');
        throw error;
      });
    await this.audit(db, org, actor, 'GRANT_APPROVED', id);
    return result.rows[0];
  }
  // Cadastro em lote (ex.: importação de CSV/Excel). Cada linha é
  // independente: uma linha com número duplicado ou inválida não derruba
  // as outras — reporta separado em `failed` pra quem chamou decidir o que
  // fazer (mostrar na tela, deixar corrigir e reenviar só as que falharam).
  // O contato já vem resolvido (criado/reaproveitado via upsert) por quem
  // chamou — este método não tem acesso ao Prisma, só ao pool cru do
  // schema judicial — e cada linha nasce com o acesso desse contato já
  // aprovado, mesma regra do cadastro avulso (ver JudicialController).
  async importCases(
    org: string,
    actor: string,
    rows: { number: string; title: string; contactId: string }[],
  ) {
    const created: NonNullable<
      Awaited<ReturnType<JudicialStore['createCaseWithGrant']>>
    >['case'][] = [];
    const failed: { number: string; title: string; reason: string }[] = [];
    for (const row of rows) {
      if (!/^\d{7}-\d{2}\.\d{4}\.8\.13\.\d{4}$/.test(row.number)) {
        failed.push({
          number: row.number,
          title: row.title,
          reason: 'FORMATO_INVALIDO',
        });
        continue;
      }
      try {
        const result = await this.createCaseWithGrant(
          org,
          actor,
          row.number,
          row.title,
          row.contactId,
        );
        created.push(result.case);
      } catch (error) {
        const duplicate =
          error instanceof Error &&
          (error.message === 'JUDICIAL_CASE_ALREADY_REGISTERED' ||
            uniqueViolation(error));
        failed.push({
          number: row.number,
          title: row.title,
          reason: duplicate ? 'JA_CADASTRADO' : 'ERRO_INESPERADO',
        });
      }
    }
    return { created, failed };
  }
  // Alertas de urgência (prazo, pendência, retorno) são sinalizados
  // manualmente pelo escritório — não existe fonte estruturada de prazo
  // processual nos snapshots do tribunal hoje pra detectar isso sozinho.
  // A notificação (Notification genérica do CRM) e o envio por WhatsApp ao
  // advogado responsável são orquestrados no controller, que já tem acesso
  // ao Prisma/WhatsApp — este método só grava o alerta em si.
  async createAlert(
    org: string,
    actor: string,
    caseId: string,
    category: string,
    content: string,
    dueAt: string | null,
  ) {
    return this.transaction(async (db) => {
      const id = randomUUID();
      const result = await db.query(
        'INSERT INTO judicial.case_alerts(id,organization_id,case_id,category,content,due_at,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
        [id, org, caseId, category, content, dueAt, actor],
      );
      await this.audit(db, org, actor, 'CASE_ALERT_CREATED', id);
      return result.rows[0];
    });
  }
  async listAlerts(org: string, caseId: string) {
    return (
      await this.pool.query(
        'SELECT * FROM judicial.case_alerts WHERE organization_id=$1 AND case_id=$2 ORDER BY resolved_at IS NOT NULL, created_at DESC',
        [org, caseId],
      )
    ).rows;
  }
  async resolveAlert(org: string, actor: string, alertId: string) {
    return this.transaction(async (db) => {
      const result = await db.query(
        'UPDATE judicial.case_alerts SET resolved_at=now() WHERE organization_id=$1 AND id=$2 AND resolved_at IS NULL RETURNING *',
        [org, alertId],
      );
      if (!result.rowCount) throw new Error('JUDICIAL_ALERT_NOT_FOUND');
      await this.audit(db, org, actor, 'CASE_ALERT_RESOLVED', alertId);
      return result.rows[0];
    });
  }
  // Só os vínculos em vigor: revogados ficam no banco e na auditoria, mas
  // não têm o que fazer na tela.
  async listGrants(org: string, caseId: string) {
    return (
      await this.pool.query(
        'SELECT g.id,g.case_id,g.contact_id,g.verified_phone,g.approved_at,g.client_document_type,g.client_document, COALESCE(c.name, g.client_name) AS name FROM judicial.grants g LEFT JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id WHERE g.organization_id=$1 AND g.case_id=$2 AND g.revoked_at IS NULL ORDER BY g.approved_at DESC',
        [org, caseId],
      )
    ).rows;
  }
  async approve(org: string, actor: string, caseId: string, contactId: string) {
    return this.transaction(async (db) => {
      const id = randomUUID();
      const result = await db.query(
        'INSERT INTO judicial.grants(id,organization_id,case_id,contact_id,verified_phone,approved_by) SELECT $1,$2,k.id,c.id,c.phone,$3 FROM judicial.cases k JOIN "Contact" c ON c."organizationId"=k.organization_id WHERE k.organization_id=$2 AND k.id=$4 AND c.id=$5 AND c."optedOutAt" IS NULL RETURNING *',
        [id, org, actor, caseId, contactId],
      );
      if (!result.rowCount) throw new Error('JUDICIAL_ACCESS_DENIED');
      await this.audit(db, org, actor, 'GRANT_APPROVED', id);
      await marcarContatoComoCliente(db, org, contactId);
      return result.rows[0];
    });
  }
  async revoke(org: string, actor: string, grantId: string) {
    return this.transaction(async (db) => {
      await db.query(
        'UPDATE judicial.grants SET revoked_at=COALESCE(revoked_at,now()) WHERE organization_id=$1 AND id=$2',
        [org, grantId],
      );
      await db.query(
        "UPDATE judicial.queries SET status='CANCELED',error_code='ACCESS_REVOKED' WHERE organization_id=$1 AND grant_id=$2 AND status IN ('PENDING','PROCESSING')",
        [org, grantId],
      );
      await this.audit(db, org, actor, 'GRANT_REVOKED', grantId);
    });
  }
  // Troca do contato autorizado de um processo (ex.: cliente mudou de
  // WhatsApp, ou o cliente sem WhatsApp passou a ter um número) — revoga o
  // grant atual e aprova um novo, com o CPF/RG que o atual tiver, no lugar de editar
  // o telefone do contato "por baixo": o telefone verificado fica
  // congelado no grant no momento da aprovação (ver activeGrant/request),
  // então editar o Contact em si deixaria o grant existente inerte sem
  // nenhum registro explícito de troca. Revogar+aprovar de novo preserva a
  // auditoria (quem revogou, quem aprovou o número novo, quando) — a
  // mesma trilha que já existe pra qualquer outra mudança de acesso.
  async replaceGrant(
    org: string,
    actor: string,
    grantId: string,
    newContactId: string,
  ) {
    return this.transaction(async (db) => {
      const current = await db.query(
        'SELECT case_id,client_document_type,client_document FROM judicial.grants WHERE organization_id=$1 AND id=$2 AND revoked_at IS NULL FOR UPDATE',
        [org, grantId],
      );
      if (!current.rowCount) throw new Error('JUDICIAL_ACCESS_DENIED');
      await db.query(
        'UPDATE judicial.grants SET revoked_at=now() WHERE organization_id=$1 AND id=$2',
        [org, grantId],
      );
      await db.query(
        "UPDATE judicial.queries SET status='CANCELED',error_code='ACCESS_REVOKED' WHERE organization_id=$1 AND grant_id=$2 AND status IN ('PENDING','PROCESSING')",
        [org, grantId],
      );
      await this.audit(db, org, actor, 'GRANT_REVOKED', grantId);
      const newId = randomUUID();
      const created = await db.query(
        'INSERT INTO judicial.grants(id,organization_id,case_id,contact_id,verified_phone,approved_by,client_document_type,client_document) SELECT $1,$2,$3,c.id,c.phone,$4,$6,$7 FROM "Contact" c WHERE c."organizationId"=$2 AND c.id=$5 AND c."optedOutAt" IS NULL RETURNING *',
        [
          newId,
          org,
          current.rows[0].case_id,
          actor,
          newContactId,
          current.rows[0].client_document_type,
          current.rows[0].client_document,
        ],
      );
      if (!created.rowCount) throw new Error('JUDICIAL_ACCESS_DENIED');
      await this.audit(db, org, actor, 'GRANT_APPROVED', newId);
      return created.rows[0];
    });
  }
  // Vínculo sem contato (cliente sem WhatsApp) vale para consultar; com
  // contato, o telefone precisa continuar o verificado e sem opt-out.
  private async activeGrant(db: Db, org: string, grantId: string) {
    const grant = (
      await db.query(
        'SELECT g.* FROM judicial.grants g WHERE g.organization_id=$1 AND g.id=$2 AND g.revoked_at IS NULL FOR UPDATE',
        [org, grantId],
      )
    ).rows[0];
    if (!grant?.contact_id) return grant;
    const contact = await db.query(
      'SELECT id FROM "Contact" WHERE "organizationId"=$1 AND id=$2 AND phone=$3 AND "optedOutAt" IS NULL FOR UPDATE',
      [org, grant.contact_id, grant.verified_phone],
    );
    return contact.rowCount ? grant : undefined;
  }
  async request(
    org: string,
    actor: string | null,
    grantId: string,
    key: string,
  ) {
    return this.transaction((db) =>
      this.requestUsing(db, org, actor, grantId, key),
    );
  }
  async requestUsing(
    db: pg.PoolClient,
    org: string,
    actor: string | null,
    grantId: string,
    key: string,
  ) {
    const grant = await this.activeGrant(db, org, grantId);
    if (!grant) throw new Error('JUDICIAL_ACCESS_DENIED');
    await db.query(
      'SELECT id FROM judicial.cases WHERE organization_id=$1 AND id=$2 FOR UPDATE',
      [org, grant.case_id],
    );
    const existing = await db.query(
      'SELECT * FROM judicial.queries WHERE organization_id=$1 AND request_key=$2',
      [org, key],
    );
    if (existing.rowCount) {
      if (existing.rows[0].grant_id !== grantId)
        throw new Error('IDEMPOTENCY_CONFLICT');
      return existing.rows[0];
    }
    const pending = await db.query(
      "SELECT id FROM judicial.queries WHERE organization_id=$1 AND case_id=$2 AND status IN ('PENDING','PROCESSING')",
      [org, grant.case_id],
    );
    if (pending.rowCount) throw new Error('QUERY_ALREADY_PENDING');
    const result = await db.query(
      'INSERT INTO judicial.queries(id,organization_id,case_id,grant_id,request_key,requested_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
      [randomUUID(), org, grant.case_id, grantId, key, actor],
    );
    await this.audit(db, org, actor, 'QUERY_REQUESTED', result.rows[0].id);
    return result.rows[0];
  }
  async claim(): Promise<QueryJob | null> {
    return this.transaction(async (db) => {
      await db.query(
        "UPDATE judicial.queries SET status='FAILED',error_code='LEASE_EXHAUSTED' WHERE status='PROCESSING' AND lease_until<now() AND attempts>=3",
      );
      const rows = await db.query(
        "SELECT q.* FROM judicial.queries q WHERE ((status='PENDING' AND available_at<=now()) OR (status='PROCESSING' AND lease_until<now())) AND attempts<3 ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1",
      );
      if (!rows.rowCount) return null;
      const job = rows.rows[0];
      const grant = await db.query(
        'SELECT g.id FROM judicial.grants g LEFT JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id WHERE g.id=$1 AND g.organization_id=$2 AND g.revoked_at IS NULL AND (g.contact_id IS NULL OR (c.phone=g.verified_phone AND c."optedOutAt" IS NULL))',
        [job.grant_id, job.organization_id],
      );
      if (!grant.rowCount) {
        await db.query(
          "UPDATE judicial.queries SET status='CANCELED',error_code='ACCESS_REVOKED' WHERE id=$1",
          [job.id],
        );
        return null;
      }
      const token = randomUUID();
      await db.query(
        "UPDATE judicial.queries SET status='PROCESSING',attempts=attempts+1,lease_token=$2,lease_until=now()+interval '60 seconds' WHERE id=$1",
        [job.id, token],
      );
      const record = await db.query(
        'SELECT process_number,tribunal FROM judicial.cases WHERE organization_id=$1 AND id=$2',
        [job.organization_id, job.case_id],
      );
      return {
        ...job,
        lease_token: token,
        attempts: job.attempts + 1,
        process_number: record.rows[0].process_number,
        tribunal: record.rows[0].tribunal,
      };
    });
  }
  async renew(job: QueryJob) {
    const result = await this.pool.query(
      "UPDATE judicial.queries SET lease_until=now()+interval '60 seconds' WHERE id=$1 AND lease_token=$2 AND status='PROCESSING' AND lease_until>now()",
      [job.id, job.lease_token],
    );
    return result.rowCount === 1;
  }
  async complete(job: QueryJob, snapshot: JudicialSnapshot) {
    return this.transaction(async (db) => {
      if (!(await this.activeGrant(db, job.organization_id, job.grant_id)))
        throw new Error('JUDICIAL_ACCESS_DENIED');
      const query = await db.query(
        "SELECT id FROM judicial.queries WHERE id=$1 AND organization_id=$2 AND lease_token=$3 AND status='PROCESSING' AND lease_until>now() FOR UPDATE",
        [job.id, job.organization_id, job.lease_token],
      );
      if (!query.rowCount) throw new Error('LEASE_LOST');
      // Não compara snapshot.tribunal com job.tribunal de propósito: quando
      // job.tribunal é 'TJMG_AUTO' o snapshot chega com o sistema concreto
      // que respondeu de verdade (TJMG_1G ou TJMG_1G_EPROC) — são
      // diferentes por design nesse caso, não um erro de escopo.
      if (
        snapshot.caseId !== job.case_id ||
        snapshot.organizationId !== job.organization_id ||
        snapshot.processNumber !== job.process_number
      )
        throw new Error('SNAPSHOT_SCOPE_MISMATCH');
      await db.query('SELECT id FROM judicial.cases WHERE id=$1 FOR UPDATE', [
        job.case_id,
      ]);
      // Descoberta automática: só grava de volta quando o caso ainda está
      // em 'TJMG_AUTO' — da próxima consulta em diante vai direto pro
      // collector certo, sem tentar PJe de novo à toa. Não-op (0 linhas) se
      // o tribunal já era concreto.
      if (job.tribunal === 'TJMG_AUTO') {
        await db.query(
          "UPDATE judicial.cases SET tribunal=$2 WHERE id=$1 AND tribunal='TJMG_AUTO'",
          [job.case_id, snapshot.tribunal],
        );
      }
      const previous = await db.query(
        'SELECT snapshot FROM judicial.snapshots WHERE organization_id=$1 AND case_id=$2 ORDER BY created_at DESC LIMIT 1',
        [job.organization_id, job.case_id],
      );
      const comparison = compareSnapshots(
        snapshot,
        previous.rows[0]?.snapshot ?? null,
      );
      await db.query(
        'INSERT INTO judicial.snapshots(id,organization_id,case_id,query_id,snapshot,comparison) VALUES($1,$2,$3,$4,$5,$6)',
        [
          randomUUID(),
          job.organization_id,
          job.case_id,
          job.id,
          JSON.stringify(snapshot),
          JSON.stringify(comparison),
        ],
      );
      await db.query(
        "UPDATE judicial.queries SET status='COMPLETED',completed_at=now(),lease_token=NULL,lease_until=NULL,error_code=NULL WHERE id=$1",
        [job.id],
      );
      await this.audit(
        db,
        job.organization_id,
        null,
        'QUERY_COMPLETED',
        job.id,
      );
    });
  }
  /**
   * Reprocessa uma consulta que terminou em falha definitiva. Devolve a
   * mesma linha à fila em vez de criar outra: a chave idempotente continua
   * valendo, o histórico não ganha consulta órfã e a entrega que aguardava
   * este resultado volta a esperar. Só `FAILED` entra aqui — cancelamento
   * vem de revogação de acesso e não se desfaz por botão.
   */
  async retryQuery(org: string, actor: string, queryId: string) {
    return this.transaction(async (db) => {
      const current = await db.query(
        'SELECT id,case_id,grant_id,status FROM judicial.queries WHERE organization_id=$1 AND id=$2 FOR UPDATE',
        [org, queryId],
      );
      if (!current.rowCount) throw new Error('QUERY_NOT_FOUND');
      const query = current.rows[0];
      if (query.status !== 'FAILED') throw new Error('QUERY_NOT_RETRYABLE');
      // Mesma ordem de travas de requestUsing: concessão e depois processo.
      if (!(await this.activeGrant(db, org, query.grant_id)))
        throw new Error('JUDICIAL_ACCESS_DENIED');
      await db.query(
        'SELECT id FROM judicial.cases WHERE organization_id=$1 AND id=$2 FOR UPDATE',
        [org, query.case_id],
      );
      const pending = await db.query(
        "SELECT id FROM judicial.queries WHERE organization_id=$1 AND case_id=$2 AND status IN ('PENDING','PROCESSING')",
        [org, query.case_id],
      );
      if (pending.rowCount) throw new Error('QUERY_ALREADY_PENDING');
      const result = await db.query(
        "UPDATE judicial.queries SET status='PENDING',attempts=0,error_code=NULL,available_at=now(),lease_token=NULL,lease_until=NULL,completed_at=NULL WHERE id=$1 RETURNING *",
        [queryId],
      );
      await this.audit(db, org, actor, 'QUERY_RETRIED', queryId);
      return result.rows[0];
    });
  }
  async fail(job: QueryJob, code: string, retryable: boolean) {
    await this.pool.query(
      "UPDATE judicial.queries SET status=$3,error_code=$4,available_at=now()+interval '30 seconds',lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2 AND status='PROCESSING'",
      [
        job.id,
        job.lease_token,
        retryable && job.attempts < 3 ? 'PENDING' : 'FAILED',
        code,
      ],
    );
  }
  async listQueries(org: string, caseId: string) {
    return (
      await this.pool.query(
        'SELECT id,status,attempts,error_code,created_at,completed_at FROM judicial.queries WHERE organization_id=$1 AND case_id=$2 ORDER BY created_at DESC LIMIT 50',
        [org, caseId],
      )
    ).rows;
  }
  async latest(org: string, caseId: string) {
    return (
      (
        await this.pool.query(
          'SELECT snapshot,comparison,created_at FROM judicial.snapshots WHERE organization_id=$1 AND case_id=$2 ORDER BY created_at DESC LIMIT 1',
          [org, caseId],
        )
      ).rows[0] ?? null
    );
  }
}

export * from './funil.js';
export * from './isolation.js';
export * from './messaging.js';
export * from './panel-metrics.js';
export * from './panel-reply.js';
