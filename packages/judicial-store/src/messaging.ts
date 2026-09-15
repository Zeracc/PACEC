import { randomUUID } from 'node:crypto';

import {
  formatJudicialMenu,
  formatJudicialSummary,
  JUDICIAL_MENU,
  type JudicialInteractive,
  parseJudicialCommand,
} from '@pacec/judicial';
import type pg from 'pg';

import type { JudicialStore } from './index.js';

export type JudicialInbound = {
  organizationId: string;
  instanceId: string;
  externalId: string;
  phone: string;
  name?: string;
  text: string;
  selectionId?: string;
};
export type JudicialSend = (input: {
  organizationId: string;
  recipientPhone: string;
  text: string;
  clientMessageId: string;
  receivedAt: Date;
  interactive?: JudicialInteractive;
}) => Promise<{ providerMessageId: string }>;
const denied =
  'Não foi possível autorizar a consulta. Fale com o escritório para conferir seu cadastro e vínculo com o processo.';

export class JudicialMessagingStore {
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
  async accept(input: JudicialInbound) {
    return this.transaction(async (db) => {
      // Serializes this sender's receipts, including limits and opt-out.
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${input.organizationId}:${input.phone}`,
      ]);
      const receipt = await db.query(
        'INSERT INTO judicial.inbound(id,organization_id,instance_id,external_id,phone) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organization_id,instance_id,external_id) DO NOTHING RETURNING id',
        [
          randomUUID(),
          input.organizationId,
          input.instanceId,
          input.externalId,
          input.phone,
        ],
      );
      if (!receipt.rowCount) return { duplicate: true };
      const inboundId = receipt.rows[0].id;
      const crm = await this.registerCrmInbound(db, input);
      const command = parseJudicialCommand(input.text, input.selectionId);
      const contacts = await db.query(
        'SELECT id,"optedOutAt" FROM "Contact" WHERE "organizationId"=$1 AND phone=$2',
        [input.organizationId, input.phone],
      );
      if (command.kind === 'stop') {
        await db.query(
          'UPDATE "Contact" SET "optedOutAt"=now(),"updatedAt"=now() WHERE "organizationId"=$1 AND phone=$2',
          [input.organizationId, input.phone],
        );
        await db.query(
          "UPDATE judicial.deliveries SET status='CANCELED',finished_at=now() WHERE organization_id=$1 AND phone=$2 AND status='PENDING'",
          [input.organizationId, input.phone],
        );
        return { stopped: true };
      }
      if (contacts.rows.some((c) => c.optedOutAt)) return { ignored: true };
      const rate = await db.query(
        "SELECT count(*)::int AS total FROM judicial.inbound WHERE organization_id=$1 AND phone=$2 AND created_at>now()-interval '1 minute'",
        [input.organizationId, input.phone],
      );
      if (rate.rows[0].total > 5) return { limited: true };
      let grantId: string | null = null;
      let queryId: string | null = null;
      let interactive: JudicialInteractive | null = null;
      let message = denied;
      if (command.kind === 'help') {
        // After asking for the team, free text waits for a person instead of repeating the menu.
        const waiting = await db.query(
          `SELECT 1 FROM "Conversation" WHERE id=$1 AND "humanRequestedAt">now()-interval '24 hours'`,
          [crm.conversationId],
        );
        if (waiting.rowCount) return { accepted: true, awaitingTeam: true };
        const office = await db.query(
          'SELECT name FROM "Organization" WHERE id=$1',
          [input.organizationId],
        );
        message = formatJudicialMenu(office.rows[0].name);
        interactive = JUDICIAL_MENU;
      }
      if (command.kind === 'team') {
        message =
          'Certo! Avisamos a equipe do escritório, que vai responder por aqui assim que possível.';
        const requested = await db.query(
          `UPDATE "Conversation" SET "humanRequestedAt"=now(),"humanRequestReason"='JUDICIAL_TEAM_REQUESTED',
             "automationState"='WAITING_HUMAN',"updatedAt"=now()
           WHERE id=$1 AND ("humanRequestedAt" IS NULL OR "humanRequestedAt"<=now()-interval '24 hours')
           RETURNING id`,
          [crm.conversationId],
        );
        if (requested.rowCount) {
          const users = await db.query(
            'SELECT id FROM "User" WHERE "organizationId"=$1 AND "isActive"=true',
            [input.organizationId],
          );
          for (const user of users.rows)
            await db.query(
              `INSERT INTO "Notification"(id,"organizationId","userId",type,"entityType","entityId",title,"createdAt")
               VALUES($1,$2,$3,'JUDICIAL_TEAM_REQUESTED','Conversation',$4,
                      'Cliente pediu atendimento da equipe',now())`,
              [randomUUID(), input.organizationId, user.id, crm.conversationId],
            );
        }
      }
      if (command.kind === 'query') {
        const grants = await db.query(
          'SELECT g.id FROM judicial.grants g JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id JOIN judicial.cases k ON k.id=g.case_id AND k.organization_id=g.organization_id WHERE g.organization_id=$1 AND c.phone=$2 AND g.verified_phone=c.phone AND g.revoked_at IS NULL AND c."optedOutAt" IS NULL AND ($3::text IS NULL OR k.process_number=$3)',
          [input.organizationId, input.phone, command.number ?? null],
        );
        if (grants.rowCount === 1) {
          grantId = grants.rows[0].id;
          // SAVEPOINT preserves the receipt if the query was rejected while checking the grant.
          await db.query('SAVEPOINT request_query');
          try {
            const query = await this.store.requestUsing(
              db,
              input.organizationId,
              null,
              grantId!,
              `whatsapp:${input.instanceId}:${input.externalId}`,
            );
            queryId = query.id;
          } catch (error) {
            await db.query('ROLLBACK TO SAVEPOINT request_query');
            if (
              !(error instanceof Error) ||
              !['QUERY_ALREADY_PENDING', 'JUDICIAL_ACCESS_DENIED'].includes(
                error.message,
              )
            )
              throw error;
            message =
              error.message === 'QUERY_ALREADY_PENDING'
                ? 'Já existe uma consulta em andamento. Aguarde e tente novamente após a conclusão.'
                : denied;
            grantId = null;
          }
          await db.query('RELEASE SAVEPOINT request_query');
        } else if ((grants.rowCount ?? 0) > 1)
          message =
            'Envie CONSULTAR seguido do número do processo que deseja acompanhar.';
      }
      await db.query(
        'INSERT INTO judicial.deliveries(id,organization_id,inbound_id,instance_id,phone,grant_id,query_id,message,interactive) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          randomUUID(),
          input.organizationId,
          inboundId,
          input.instanceId,
          input.phone,
          grantId,
          queryId,
          queryId ? null : message,
          interactive ? JSON.stringify(interactive) : null,
        ],
      );
      return { accepted: true };
    });
  }

  async updateDeliveryStatus(
    organizationId: string,
    instanceId: string,
    providerMessageId: string,
    status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED',
  ) {
    const ranks = { ACCEPTED: 0, SENT: 1, DELIVERED: 2, READ: 3 } as const;
    return this.transaction(async (db) => {
      const current = await db.query(
        `SELECT id,status FROM judicial.deliveries
         WHERE organization_id=$1 AND instance_id=$2 AND provider_message_id=$3
         FOR UPDATE`,
        [organizationId, instanceId, providerMessageId],
      );
      if (!current.rowCount) return { updated: false };
      const previous: string = current.rows[0].status;
      if (
        status !== 'FAILED' &&
        previous in ranks &&
        ranks[previous as keyof typeof ranks] >= ranks[status]
      )
        return { updated: false };
      await db.query(
        `UPDATE judicial.deliveries SET status=$2,finished_at=now() WHERE id=$1`,
        [current.rows[0].id, status],
      );
      await db.query(
        `UPDATE "Message" SET status=$3::"MessageStatus",
           "deliveredAt"=CASE WHEN $3 IN ('DELIVERED','READ') THEN COALESCE("deliveredAt",now()) ELSE "deliveredAt" END,
           "readAt"=CASE WHEN $3='READ' THEN now() ELSE "readAt" END,
           "failedAt"=CASE WHEN $3='FAILED' THEN now() ELSE "failedAt" END
         WHERE "organizationId"=$1 AND "providerMessageId"=$2 AND direction='OUTBOUND'`,
        [organizationId, providerMessageId, status],
      );
      return { updated: true };
    });
  }

  private async registerCrmInbound(db: pg.PoolClient, input: JudicialInbound) {
    // The panel can only reply through a conversation bound to its WhatsApp instance.
    const instance = await db.query(
      `SELECT id FROM "WhatsAppInstance"
       WHERE "organizationId"=$1 AND "externalInstanceId"=$2
         AND provider IN ('UAZAPI','META_CLOUD')
       LIMIT 1`,
      [input.organizationId, input.instanceId],
    );
    const whatsappInstanceId: string | null = instance.rows[0]?.id ?? null;
    const contactId = randomUUID();
    const contact = await db.query(
      `INSERT INTO "Contact"(id,"organizationId",phone,name,"createdAt","updatedAt")
       VALUES($1,$2,$3,$4,now(),now())
       ON CONFLICT("organizationId",phone) DO UPDATE SET
         name=COALESCE("Contact".name,EXCLUDED.name),"updatedAt"=now()
       RETURNING id`,
      [contactId, input.organizationId, input.phone, input.name ?? null],
    );
    const resolvedContactId: string = contact.rows[0].id;

    let stage = await db.query(
      `SELECT s.id FROM "PipelineStage" s
       JOIN "Pipeline" p ON p.id=s."pipelineId"
       WHERE s."organizationId"=$1 AND p."isDefault"=true
       ORDER BY s.position LIMIT 1`,
      [input.organizationId],
    );
    if (!stage.rowCount) {
      const pipelineId = randomUUID();
      await db.query(
        `INSERT INTO "Pipeline"(id,"organizationId",name,"isDefault","createdAt","updatedAt")
         VALUES($1,$2,'Atendimento jurídico',true,now(),now())
         ON CONFLICT("organizationId",name) DO UPDATE SET "isDefault"=true,"updatedAt"=now()`,
        [pipelineId, input.organizationId],
      );
      const pipeline = await db.query(
        `SELECT id FROM "Pipeline" WHERE "organizationId"=$1 AND name='Atendimento jurídico'`,
        [input.organizationId],
      );
      const stageId = randomUUID();
      await db.query(
        `INSERT INTO "PipelineStage"(id,"organizationId","pipelineId",name,position,"createdAt","updatedAt")
         VALUES($1,$2,$3,'Novo contato',0,now(),now())
         ON CONFLICT("pipelineId",name) DO NOTHING`,
        [stageId, input.organizationId, pipeline.rows[0].id],
      );
      stage = await db.query(
        `SELECT id FROM "PipelineStage" WHERE "pipelineId"=$1 ORDER BY position LIMIT 1`,
        [pipeline.rows[0].id],
      );
    }

    let lead = await db.query(
      `SELECT id FROM "Lead" WHERE "organizationId"=$1 AND "contactId"=$2
       AND status IN ('NEW','QUALIFYING','QUALIFIED','NURTURING')
       ORDER BY "createdAt" DESC LIMIT 1`,
      [input.organizationId, resolvedContactId],
    );
    if (!lead.rowCount) {
      const leadId = randomUUID();
      await db.query(
        `INSERT INTO "Lead"(id,"organizationId","contactId","pipelineStageId",status,source,"createdAt","updatedAt")
         VALUES($1,$2,$3,$4,'NEW','WHATSAPP',now(),now())`,
        [leadId, input.organizationId, resolvedContactId, stage.rows[0].id],
      );
      lead = { ...lead, rows: [{ id: leadId }], rowCount: 1 };
    }
    const leadId: string = lead.rows[0].id;

    let conversation = await db.query(
      `SELECT id FROM "Conversation" WHERE "organizationId"=$1 AND "contactId"=$2
       AND status<>'CLOSED' ORDER BY "lastMessageAt" DESC NULLS LAST LIMIT 1`,
      [input.organizationId, resolvedContactId],
    );
    if (!conversation.rowCount) {
      const conversationId = randomUUID();
      await db.query(
        `INSERT INTO "Conversation"(id,"organizationId","contactId","leadId","whatsappInstanceId",status,"automationState","unreadCount","lastMessageAt","createdAt","updatedAt")
         VALUES($1,$2,$3,$4,$5,'OPEN','WAITING_HUMAN',1,now(),now(),now())`,
        [
          conversationId,
          input.organizationId,
          resolvedContactId,
          leadId,
          whatsappInstanceId,
        ],
      );
      conversation = {
        ...conversation,
        rows: [{ id: conversationId }],
        rowCount: 1,
      };
    } else {
      await db.query(
        `UPDATE "Conversation" SET "leadId"=COALESCE("leadId",$2),
         "whatsappInstanceId"=COALESCE("whatsappInstanceId",$3),"unreadCount"="unreadCount"+1,
         "lastMessageAt"=now(),"updatedAt"=now() WHERE id=$1`,
        [conversation.rows[0].id, leadId, whatsappInstanceId],
      );
    }
    await db.query(
      `INSERT INTO "Message"(id,"organizationId","conversationId","providerMessageId",direction,type,status,content,"providerTimestamp","createdAt")
       VALUES($1,$2,$3,$4,'INBOUND','TEXT','DELIVERED',$5,now(),now())
       ON CONFLICT("organizationId","providerMessageId") DO NOTHING`,
      [
        randomUUID(),
        input.organizationId,
        conversation.rows[0].id,
        input.externalId,
        input.text,
      ],
    );
    return {
      contactId: resolvedContactId,
      leadId,
      conversationId: conversation.rows[0].id,
    };
  }
  // Bot replies appear in the panel conversation next to the client's messages.
  private async registerCrmOutbound(
    db: pg.PoolClient,
    input: {
      organizationId: string;
      instanceId: string;
      phone: string;
      deliveryId: string;
      text: string;
      interactive: JudicialInteractive | null;
      providerMessageId: string | null;
      failureCode: string | null;
    },
  ) {
    const conversation = await db.query(
      `SELECT v.id FROM "Conversation" v
       JOIN "Contact" c ON c.id=v."contactId" AND c."organizationId"=v."organizationId"
       WHERE v."organizationId"=$1 AND c.phone=$2 AND v.status<>'CLOSED'
       ORDER BY v."lastMessageAt" DESC NULLS LAST LIMIT 1`,
      [input.organizationId, input.phone],
    );
    if (!conversation.rowCount) return;
    const instance = await db.query(
      `SELECT id FROM "WhatsAppInstance"
       WHERE "organizationId"=$1 AND "externalInstanceId"=$2
         AND provider IN ('UAZAPI','META_CLOUD')
       LIMIT 1`,
      [input.organizationId, input.instanceId],
    );
    const status = input.providerMessageId ? 'SENT' : 'FAILED';
    // Same shape as the Contábil qualification engine uses for choice messages.
    await db.query(
      `INSERT INTO "Message"(id,"organizationId","conversationId","whatsappInstanceId","providerMessageId","clientMessageId",
         direction,type,status,content,"rawPayload","sentAt","failedAt","failureCode","createdAt")
       VALUES($1,$2,$3,$4,$5,$6,'OUTBOUND',$7::"MessageType",$8::"MessageStatus",$9,$10::jsonb,
         CASE WHEN $8='SENT' THEN now() END,CASE WHEN $8='FAILED' THEN now() END,$11,now())
       ON CONFLICT DO NOTHING`,
      [
        randomUUID(),
        input.organizationId,
        conversation.rows[0].id,
        instance.rows[0]?.id ?? null,
        input.providerMessageId,
        input.deliveryId,
        input.interactive ? 'INTERACTIVE' : 'TEXT',
        status,
        input.text,
        input.interactive
          ? JSON.stringify({
              kind: 'choice',
              options: input.interactive.options,
              presentation: 'button',
              footer: input.interactive.footer,
            })
          : null,
        input.failureCode,
      ],
    );
    await db.query(
      `UPDATE "Conversation" SET "lastMessageAt"=now(),"updatedAt"=now() WHERE id=$1`,
      [conversation.rows[0].id],
    );
  }

  async dispatchOne(org: string, instance: string, send: JudicialSend) {
    const delivery = await this.transaction(async (db) => {
      // An expired send is ambiguous: never automatically send it again.
      await db.query(
        "UPDATE judicial.deliveries SET status='UNKNOWN',finished_at=now() WHERE organization_id=$1 AND instance_id=$2 AND status='SENDING' AND started_at<now()-interval '2 minutes'",
        [org, instance],
      );
      const result = await db.query(
        "SELECT d.* FROM judicial.deliveries d LEFT JOIN judicial.queries q ON q.id=d.query_id WHERE d.organization_id=$1 AND d.instance_id=$2 AND d.status='PENDING' AND (d.query_id IS NULL OR q.status IN ('COMPLETED','FAILED','CANCELED')) ORDER BY d.created_at FOR UPDATE OF d SKIP LOCKED LIMIT 1",
        [org, instance],
      );
      if (!result.rowCount) return null;
      await db.query(
        "UPDATE judicial.deliveries SET status='SENDING',started_at=now() WHERE id=$1",
        [result.rows[0].id],
      );
      return result.rows[0];
    });
    if (!delivery) return false;
    await this.transaction(async (db) => {
      // Keep authorization locks until the bounded provider attempt finishes.
      // A concurrent revoke either wins before this point or waits for this attempt.
      let authorized = true;
      if (delivery.grant_id) {
        const grant = await db.query(
          'SELECT g.id FROM judicial.grants g JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id WHERE g.organization_id=$1 AND g.id=$2 AND g.revoked_at IS NULL AND c.phone=g.verified_phone AND c.phone=$3 AND c."optedOutAt" IS NULL FOR UPDATE OF g,c',
          [org, delivery.grant_id, delivery.phone],
        );
        authorized = grant.rowCount === 1;
      } else {
        const contact = await db.query(
          'SELECT "optedOutAt" FROM "Contact" WHERE "organizationId"=$1 AND phone=$2 FOR UPDATE',
          [org, delivery.phone],
        );
        authorized = !contact.rows.some((c) => c.optedOutAt);
      }
      const current = await db.query(
        "SELECT id FROM judicial.deliveries WHERE id=$1 AND status='SENDING' FOR UPDATE",
        [delivery.id],
      );
      if (!current.rowCount) return;
      if (!authorized) {
        await db.query(
          "UPDATE judicial.deliveries SET status='CANCELED',finished_at=now() WHERE id=$1",
          [delivery.id],
        );
        return;
      }
      let message: string = delivery.message;
      if (delivery.query_id) {
        const result = await db.query(
          'SELECT q.status,s.snapshot,s.comparison FROM judicial.queries q LEFT JOIN judicial.snapshots s ON s.query_id=q.id AND s.organization_id=q.organization_id WHERE q.id=$1 AND q.organization_id=$2 AND q.grant_id=$3',
          [delivery.query_id, org, delivery.grant_id],
        );
        const resultRow = result.rows[0];
        if (resultRow?.status === 'COMPLETED' && resultRow.snapshot)
          message = formatJudicialSummary(
            resultRow.snapshot,
            resultRow.comparison,
          );
        else if (resultRow?.status === 'FAILED')
          message =
            'Não foi possível concluir a consulta ao tribunal. Isso não significa ausência de novidades. Tente novamente mais tarde ou fale com o escritório.';
        else {
          await db.query(
            "UPDATE judicial.deliveries SET status='CANCELED',finished_at=now() WHERE id=$1",
            [delivery.id],
          );
          return;
        }
      }
      let providerId: string | null = null;
      let status = 'UNKNOWN';
      let failureCode: string | null = null;
      try {
        const result = await send({
          organizationId: org,
          recipientPhone: delivery.phone,
          text: message,
          clientMessageId: delivery.id,
          receivedAt: new Date(delivery.created_at),
          interactive: delivery.interactive ?? undefined,
        });
        providerId = result.providerMessageId;
        status = 'ACCEPTED';
      } catch (error) {
        if (
          error instanceof Error &&
          [
            'JUDICIAL_META_TEMPLATE_REQUIRED',
            'JUDICIAL_META_TEMPLATE_NOT_APPROVED',
          ].includes(error.message)
        ) {
          status = 'BLOCKED';
          failureCode = error.message;
        } else {
          // Other failures remain UNKNOWN: a timeout may occur after acceptance.
          // Provider codes (e.g. META_100) carry no phone or message content.
          const code = (error as { code?: unknown } | null)?.code;
          failureCode =
            typeof code === 'string'
              ? code
              : error instanceof Error
                ? error.name
                : 'UNKNOWN_ERROR';
        }
        console.error(
          JSON.stringify({
            event: 'judicial.delivery.failed',
            deliveryId: delivery.id,
            status,
            code: failureCode,
          }),
        );
      }
      await db.query(
        'UPDATE judicial.deliveries SET status=$2,provider_message_id=$3,failure_code=$4,finished_at=now() WHERE id=$1',
        [delivery.id, status, providerId, failureCode],
      );
      await this.registerCrmOutbound(db, {
        organizationId: org,
        instanceId: instance,
        phone: delivery.phone,
        deliveryId: delivery.id,
        text: message,
        interactive: delivery.interactive ?? null,
        providerMessageId: providerId,
        failureCode: providerId ? null : (failureCode ?? status),
      });
      if (status === 'BLOCKED') {
        const users = await db.query(
          'SELECT id FROM "User" WHERE "organizationId"=$1 AND "isActive"=true',
          [org],
        );
        for (const user of users.rows)
          await db.query(
            `INSERT INTO "Notification"(id,"organizationId","userId",type,"entityType","entityId",title,"createdAt")
             VALUES($1,$2,$3,'JUDICIAL_WHATSAPP_TEMPLATE_REQUIRED','JUDICIAL_DELIVERY',$4,
                    'Resposta jurídica exige template Meta aprovado',now())`,
            [randomUUID(), org, user.id, delivery.id],
          );
      }
      await db.query(
        'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,NULL,$3,$4)',
        [randomUUID(), org, `WHATSAPP_${status}`, delivery.id],
      );
    });
    return true;
  }
  async listDeliveries(org: string) {
    return (
      await this.store.pool.query(
        'SELECT id,query_id,status,failure_code,created_at,started_at,finished_at FROM judicial.deliveries WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 100',
        [org],
      )
    ).rows;
  }
}
