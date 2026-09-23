import { randomUUID } from 'node:crypto';

import {
  CASE_UPDATE_MORE_PENDING,
  CASE_UPDATE_NONE_PENDING,
  formatJudicialAppointmentConfirmation,
  formatJudicialCancellation,
  formatJudicialMenu,
  formatJudicialReschedulePrompt,
  formatJudicialServicePrompt,
  formatJudicialSlot,
  formatJudicialSlotPrompt,
  formatJudicialSummary,
  isJudicialMenuSelection,
  JUDICIAL_SEM_REUNIAO,
  type JudicialInteractive,
  judicialMenu,
  judicialRescheduleMenu,
  type JudicialSchedulableService,
  judicialServiceMenu,
  judicialSlotMenu,
  parseJudicialCommand,
} from '@pacec/judicial';
import { BusinessCalendar } from '@pacec/scheduling';
import type pg from 'pg';

import { avancarFunil, FUNIL_EM_ATENDIMENTO } from './funil.js';
import type { JudicialStore } from './index.js';
import { contactPhoneVariants } from './phone.js';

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
type SchedulableService = JudicialSchedulableService & {
  meetingLeadTimeHours: number;
};
type OrganizationSchedule = {
  name: string;
  timezone: string;
  businessHours: unknown;
};
// Mandar o cliente "falar com o escritório" sem avisar ninguém deixava ele
// preso: o "OK" que ele respondia em seguida caía no menu e recomeçava o
// atendimento do zero (lista de melhorias do responsável, 23/09/2026). As
// duas respostas agora registram o pedido, como FALAR COM A EQUIPE.
const denied =
  'Não consegui autorizar a consulta agora. Avisei a equipe do escritório para conferir seu cadastro e o vínculo com o processo — alguém responde por aqui.';
const semVinculo =
  'Não encontrei nenhum processo vinculado a este número. Avisei a equipe do escritório para conferir seu cadastro e o vínculo — alguém responde por aqui.';
// Agradecer ou confirmar encerra o assunto. Repetir a lista de serviços aí
// faz o atendimento parecer mal configurado (mesma lista de melhorias).
const ack = 'Por nada! Se precisar de mais alguma coisa, é só chamar por aqui.';
const ackAguardandoEquipe =
  'Combinado! A equipe do escritório já foi avisada e responde por aqui assim que possível.';
// Substitui o silêncio do limite por minuto (achado 10 da homologação).
const rateLimited =
  'Chegaram muitas mensagens em pouco tempo e não consegui responder todas. Aguarde um minuto e envie de novo a última que ficou sem resposta.';
const schedulingUnavailable =
  'No momento não há atendimentos disponíveis para agendamento por aqui. Responda FALAR COM A EQUIPE que alguém do escritório ajuda.';
const noSlots =
  'Não encontrei horários livres nos próximos dias. Responda FALAR COM A EQUIPE que o escritório combina um horário com você.';
const slotTaken =
  'Esse horário acabou de ser reservado. Responda AGENDAR para ver os horários que continuam livres.';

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
      // A typed number means "the nth option I was shown", so the last menu
      // sent to this sender is what resolves it.
      const lastMenu = await db.query<{
        interactive: JudicialInteractive | null;
      }>(
        `SELECT interactive FROM judicial.deliveries
         WHERE organization_id=$1 AND phone=$2 AND interactive IS NOT NULL
         ORDER BY created_at DESC LIMIT 1`,
        [input.organizationId, input.phone],
      );
      // O mesmo cliente pode estar cadastrado com ou sem o nono dígito.
      const phones = contactPhoneVariants(input.phone);
      const offered = lastMenu.rows[0]?.interactive?.options.map(
        (option) => option.id,
      );
      const command = parseJudicialCommand(
        input.text,
        input.selectionId,
        offered,
      );
      // Marcado antes do limite: escolher um horário na lista são vários
      // toques seguidos que não são abuso (achado 10 da homologação).
      const fromMenu = isJudicialMenuSelection(
        input.text,
        input.selectionId,
        offered,
      );
      if (fromMenu)
        await db.query(
          'UPDATE judicial.inbound SET from_menu=true WHERE id=$1',
          [inboundId],
        );
      const contacts = await db.query(
        'SELECT id,"optedOutAt" FROM "Contact" WHERE "organizationId"=$1 AND phone=ANY($2::text[])',
        [input.organizationId, phones],
      );
      if (command.kind === 'stop') {
        await db.query(
          'UPDATE "Contact" SET "optedOutAt"=now(),"updatedAt"=now() WHERE "organizationId"=$1 AND phone=ANY($2::text[])',
          [input.organizationId, phones],
        );
        // A revogação entra no histórico do consentimento, que é imutável e
        // vai na exportação do contato (docs/uazapi.md).
        for (const registro of contacts.rows)
          await db.query(
            `INSERT INTO "WhatsAppConsent"(id,"organizationId","contactId",action,source,
               categories,evidence,"occurredAt","createdAt")
             VALUES($1,$2,$3,'REVOKED','WHATSAPP_OPT_OUT',
               ARRAY['SERVICE']::"WhatsAppConsentCategory"[],$4,now(),now())`,
            [
              randomUUID(),
              input.organizationId,
              registro.id,
              `provider-message:${input.externalId}`,
            ],
          );
        // O aviso de atualização vai para o telefone do vínculo, que pode ser
        // a outra forma do mesmo número.
        await db.query(
          "UPDATE judicial.deliveries SET status='CANCELED',finished_at=now() WHERE organization_id=$1 AND phone=ANY($2::text[]) AND status='PENDING'",
          [input.organizationId, phones],
        );
        return { stopped: true };
      }
      if (contacts.rows.some((c) => c.optedOutAt)) return { ignored: true };
      // Dois tetos, porque são dois riscos diferentes: cinco mensagens
      // digitadas por minuto contêm quem escreve sem parar, e vinte no total
      // contêm quem repete o mesmo toque sem parar. Antes havia um só, e ele
      // barrava no meio do agendamento quem estava apenas usando o menu
      // (achado 10 da homologação). O teto das digitadas não alcança um toque
      // de menu: senão quem escreveu demais ficaria sem conseguir nem
      // escolher um horário no minuto seguinte.
      const rate = await db.query<{ typed: number; total: number }>(
        `SELECT count(*) FILTER (WHERE from_menu=false)::int AS typed,
                count(*)::int AS total
         FROM judicial.inbound
         WHERE organization_id=$1 AND phone=$2 AND created_at>now()-interval '1 minute'`,
        [input.organizationId, input.phone],
      );
      const limite = rate.rows[0]!;
      if ((!fromMenu && limite.typed > 5) || limite.total > 20) {
        // Descartar em silêncio deixava o cliente sem resposta e sem
        // explicação. Um aviso por janela: quem mandou vinte mensagens
        // seguidas recebe uma explicação, não vinte.
        const avisado = await db.query(
          "SELECT 1 FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2 AND kind='RATE_LIMIT_NOTICE' AND created_at>now()-interval '1 minute'",
          [input.organizationId, input.phone],
        );
        if (avisado.rowCount) return { limited: true };
        await db.query(
          `INSERT INTO judicial.deliveries(id,organization_id,inbound_id,instance_id,phone,message,kind)
           VALUES($1,$2,$3,$4,$5,$6,'RATE_LIMIT_NOTICE')`,
          [
            randomUUID(),
            input.organizationId,
            inboundId,
            input.instanceId,
            input.phone,
            rateLimited,
          ],
        );
        return { limited: true, notified: true };
      }
      let grantId: string | null = null;
      let queryId: string | null = null;
      let interactive: JudicialInteractive | null = null;
      let message = denied;
      let caseUpdate: { caseId: string; communicationId: string } | null = null;
      if (command.kind === 'help') {
        // After asking for the team, free text waits for a person instead of repeating the menu.
        const waiting = await db.query(
          `SELECT 1 FROM "Conversation" WHERE id=$1 AND "humanRequestedAt">now()-interval '24 hours'`,
          [crm.conversationId],
        );
        if (waiting.rowCount) return { accepted: true, awaitingTeam: true };
        const office = await this.organization(db, input.organizationId);
        message = formatJudicialMenu(office.name);
        interactive = judicialMenu({
          scheduling: await this.schedulingOffered(
            db,
            input.organizationId,
            office,
          ),
        });
      }
      if (command.kind === 'ack') {
        // A resposta depende de onde a conversa parou. Quem espera uma
        // pessoa ouve que ela foi avisada; quem tem reunião ouve a reunião;
        // o resto ouve um "por nada" — nunca o menu de novo.
        const waiting = await db.query(
          `SELECT 1 FROM "Conversation" WHERE id=$1 AND "humanRequestedAt">now()-interval '24 hours'`,
          [crm.conversationId],
        );
        const marcado = await this.agendamentoVivo(
          db,
          input.organizationId,
          crm.conversationId,
        );
        if (waiting.rowCount) message = ackAguardandoEquipe;
        else if (marcado) {
          const office = await this.organization(db, input.organizationId);
          message = `Combinado! Sua reunião continua marcada para ${formatJudicialSlot(marcado.startsAt, office.timezone)}. Para mudar de horário responda REMARCAR; para desmarcar, CANCELAR.`;
        } else message = ack;
      }
      if (command.kind === 'schedule') {
        // Quem já tem horário ouve isso agora, e não depois de percorrer a
        // lista de serviços e os horários para receber a mesma resposta no
        // fim (achado 5 da homologação).
        const marcado = await this.agendamentoVivo(
          db,
          input.organizationId,
          crm.conversationId,
        );
        const services = marcado
          ? []
          : await this.activeServices(db, input.organizationId);
        if (marcado)
          message = this.avisoDeAgendamentoVivo(
            marcado.startsAt,
            (await this.organization(db, input.organizationId)).timezone,
          );
        else if (!services.length) message = schedulingUnavailable;
        else {
          message = formatJudicialServicePrompt();
          interactive = judicialServiceMenu(services);
        }
      }
      if (command.kind === 'service') {
        const office = await this.organization(db, input.organizationId);
        // Mesmo motivo do achado 5: quem já tem horário pode tocar numa lista
        // de serviços antiga, e ouvir isso aqui é melhor do que escolher um
        // horário para ser recusado no fim.
        const marcado = await this.agendamentoVivo(
          db,
          input.organizationId,
          crm.conversationId,
        );
        const [service] = marcado
          ? []
          : await this.activeServices(
              db,
              input.organizationId,
              command.serviceId,
            );
        const slots = service
          ? await this.availableSlots(db, input.organizationId, office, service)
          : [];
        if (marcado)
          message = this.avisoDeAgendamentoVivo(
            marcado.startsAt,
            office.timezone,
          );
        else if (!service) message = schedulingUnavailable;
        else if (!slots.length) message = noSlots;
        else {
          message = formatJudicialSlotPrompt(service.name);
          interactive = judicialSlotMenu(slots, office.timezone);
        }
      }
      if (command.kind === 'slot') {
        message = await this.book(db, input.organizationId, {
          serviceId: command.serviceId,
          startsAt: command.startsAt,
          contactId: crm.contactId,
          leadId: crm.leadId,
          conversationId: crm.conversationId,
        });
      }
      if (command.kind === 'reschedule') {
        const office = await this.organization(db, input.organizationId);
        const marcado = await this.agendamentoVivo(
          db,
          input.organizationId,
          crm.conversationId,
        );
        const [service] = marcado?.serviceId
          ? await this.activeServices(
              db,
              input.organizationId,
              marcado.serviceId,
            )
          : [];
        // O horário atual não aparece na lista porque `availableSlots` já
        // desconta as reuniões marcadas, inclusive a dele.
        const slots =
          marcado && service
            ? await this.availableSlots(
                db,
                input.organizationId,
                office,
                service,
              )
            : [];
        if (!marcado) message = JUDICIAL_SEM_REUNIAO;
        else if (!slots.length) message = noSlots;
        else {
          message = formatJudicialReschedulePrompt(
            marcado.startsAt,
            office.timezone,
          );
          interactive = judicialRescheduleMenu(
            marcado.id,
            slots,
            office.timezone,
          );
        }
      }
      if (command.kind === 'reslot') {
        message = await this.remarcar(db, input.organizationId, {
          appointmentId: command.appointmentId,
          startsAt: command.startsAt,
          conversationId: crm.conversationId,
        });
      }
      if (command.kind === 'cancel') {
        message = await this.cancelar(
          db,
          input.organizationId,
          crm.conversationId,
        );
      }
      if (command.kind === 'team') {
        message =
          'Certo! Avisamos a equipe do escritório, que vai responder por aqui assim que possível.';
        await this.pedirEquipe(db, input.organizationId, crm, {
          reason: 'JUDICIAL_TEAM_REQUESTED',
          type: 'JUDICIAL_TEAM_REQUESTED',
          title: 'Cliente pediu atendimento da equipe',
        });
      }
      if (command.kind === 'query') {
        const grants = await db.query(
          'SELECT g.id FROM judicial.grants g JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id JOIN judicial.cases k ON k.id=g.case_id AND k.organization_id=g.organization_id WHERE g.organization_id=$1 AND c.phone=ANY($2::text[]) AND g.verified_phone=c.phone AND g.revoked_at IS NULL AND c."optedOutAt" IS NULL AND ($3::text IS NULL OR k.process_number=$3)',
          [input.organizationId, phones, command.number ?? null],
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
            // Consultar o próprio processo tira o lead de "Novo contato",
            // onde ele ficava para sempre (lista de melhorias do
            // responsável, 23/09/2026). Quem vira "Cliente" é quem o
            // escritório vinculou a um processo, e isso acontece no painel.
            await avancarFunil(
              db,
              input.organizationId,
              crm.leadId,
              FUNIL_EM_ATENDIMENTO,
            );
          } catch (error) {
            await db.query('ROLLBACK TO SAVEPOINT request_query');
            if (
              !(error instanceof Error) ||
              !['QUERY_ALREADY_PENDING', 'JUDICIAL_ACCESS_DENIED'].includes(
                error.message,
              )
            )
              throw error;
            if (error.message === 'QUERY_ALREADY_PENDING')
              message =
                'Já existe uma consulta em andamento. Aguarde e tente novamente após a conclusão.';
            else {
              message = denied;
              await this.pedirEquipe(db, input.organizationId, crm, {
                reason: 'JUDICIAL_GRANT_DENIED',
                type: 'JUDICIAL_TEAM_REQUESTED',
                title: 'Consulta recusada ao cliente: confira o vínculo',
              });
            }
            grantId = null;
          }
          await db.query('RELEASE SAVEPOINT request_query');
        } else if ((grants.rowCount ?? 0) > 1)
          message =
            'Envie CONSULTAR seguido do número do processo que deseja acompanhar.';
        else {
          // Sem vínculo não há o que consultar. Quem chegou até aqui precisa
          // de uma pessoa, então o pedido fica registrado em vez de só pedir
          // ao cliente que procure o escritório.
          message = semVinculo;
          await this.pedirEquipe(db, input.organizationId, crm, {
            reason: 'JUDICIAL_GRANT_MISSING',
            type: 'JUDICIAL_TEAM_REQUESTED',
            title: 'Cliente tentou consultar um processo sem vínculo aprovado',
          });
        }
      }
      if (command.kind === 'update') {
        // Resumo aprovado pelo advogado, guardado no aviso já enviado. Um por
        // resposta: cada entrega revalida o vínculo do próprio processo.
        // Envio incerto conta — se o cliente respondeu, o aviso chegou.
        const notices = await db.query<{
          id: string;
          grant_id: string;
          case_id: string;
          communication_id: string;
          summary: string;
        }>(
          `SELECT d.id, d.grant_id, d.case_id, d.communication_id, d.summary
           FROM judicial.deliveries d
           JOIN judicial.grants g ON g.id=d.grant_id AND g.organization_id=d.organization_id
           JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id
           WHERE d.organization_id=$1 AND d.kind='CASE_UPDATE_NOTICE' AND d.phone=ANY($2::text[])
             AND d.summary_released_at IS NULL
             AND d.status IN ('ACCEPTED','SENT','DELIVERED','READ','UNKNOWN')
             AND d.created_at>now()-interval '30 days'
             AND g.revoked_at IS NULL AND c.phone=g.verified_phone AND c."optedOutAt" IS NULL
           ORDER BY d.created_at
           FOR UPDATE OF d`,
          [input.organizationId, phones],
        );
        const notice = notices.rows[0];
        if (!notice) message = CASE_UPDATE_NONE_PENDING;
        else {
          await db.query(
            'UPDATE judicial.deliveries SET summary_released_at=now() WHERE id=$1',
            [notice.id],
          );
          grantId = notice.grant_id;
          caseUpdate = {
            caseId: notice.case_id,
            communicationId: notice.communication_id,
          };
          message =
            notices.rows.length > 1
              ? `${notice.summary}\n\n${CASE_UPDATE_MORE_PENDING}`
              : notice.summary;
        }
      }
      await db.query(
        'INSERT INTO judicial.deliveries(id,organization_id,inbound_id,instance_id,phone,grant_id,query_id,message,interactive,kind,case_id,communication_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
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
          caseUpdate ? 'CASE_UPDATE_SUMMARY' : 'REPLY',
          caseUpdate?.caseId ?? null,
          caseUpdate?.communicationId ?? null,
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
    // Código do provedor (ex.: META_131026). Sem ele o painel mostra
    // "Falha no envio" e nada mais, e cada causa pede uma ação diferente:
    // número inexistente, janela de 24 horas, conta bloqueada, token vencido.
    failureCode?: string,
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
      if (status === 'FAILED' && previous !== 'FAILED')
        await this.alertUndelivered(
          db,
          organizationId,
          current.rows[0].id,
          status,
        );
      if (
        status !== 'FAILED' &&
        previous in ranks &&
        ranks[previous as keyof typeof ranks] >= ranks[status]
      )
        return { updated: false };
      // O código só acompanha a falha: um SENT posterior não apaga o motivo
      // de uma falha anterior, e sucesso nenhum inventa código.
      const code = status === 'FAILED' ? (failureCode ?? null) : null;
      await db.query(
        `UPDATE judicial.deliveries
            SET status=$2,finished_at=now(),
                failure_code=CASE WHEN $2='FAILED' THEN $3 ELSE failure_code END
          WHERE id=$1`,
        [current.rows[0].id, status, code],
      );
      await db.query(
        `UPDATE "Message" SET status=$3::"MessageStatus",
           "deliveredAt"=CASE WHEN $3 IN ('DELIVERED','READ') THEN COALESCE("deliveredAt",now()) ELSE "deliveredAt" END,
           "readAt"=CASE WHEN $3='READ' THEN now() ELSE "readAt" END,
           "failedAt"=CASE WHEN $3='FAILED' THEN now() ELSE "failedAt" END,
           "failureCode"=CASE WHEN $3='FAILED' THEN $4 ELSE "failureCode" END
         WHERE "organizationId"=$1 AND "providerMessageId"=$2 AND direction='OUTBOUND'`,
        [organizationId, providerMessageId, status, code],
      );
      return { updated: true };
    });
  }

  /**
   * O que o cliente veria agora no WhatsApp, montado pelo mesmo código que
   * responde de verdade — nada é enviado nem gravado. Serve à tela Catálogo,
   * para o efeito de cada mudança ficar explícito antes de chegar ao cliente.
   */
  async preview(organizationId: string) {
    const db = await this.store.pool.connect();
    try {
      const office = await this.organization(db, organizationId);
      const services = await this.activeServices(db, organizationId);
      const scheduling = await this.schedulingOffered(
        db,
        organizationId,
        office,
      );
      const slots = [];
      for (const service of services) {
        const offered = await this.availableSlots(
          db,
          organizationId,
          office,
          service,
        );
        slots.push({
          serviceId: service.id,
          serviceName: service.name,
          prompt: formatJudicialSlotPrompt(service.name),
          options: judicialSlotMenu(offered, office.timezone).options,
        });
      }
      return {
        office: office.name,
        timezone: office.timezone,
        scheduling,
        greeting: formatJudicialMenu(office.name),
        menu: judicialMenu({ scheduling }).options,
        servicePrompt: formatJudicialServicePrompt(),
        services: services.length ? judicialServiceMenu(services).options : [],
        slots,
      };
    } finally {
      db.release();
    }
  }

  private async organization(
    db: pg.PoolClient,
    organizationId: string,
  ): Promise<OrganizationSchedule> {
    const result = await db.query<OrganizationSchedule>(
      'SELECT name,timezone,"businessHours" FROM "Organization" WHERE id=$1',
      [organizationId],
    );
    return result.rows[0]!;
  }

  // The catalogue is the Service table of the Jurídico database, managed by
  // the system owner (apps/juridico-api/src/judicial-services.controller.ts).
  private async activeServices(
    db: pg.PoolClient,
    organizationId: string,
    serviceId?: string,
  ) {
    const result = await db.query<SchedulableService>(
      `SELECT id,name,description,"meetingDurationMinutes","meetingLeadTimeHours"
       FROM "Service"
       WHERE "organizationId"=$1 AND "isActive"=true AND ($2::uuid IS NULL OR id=$2)
       ORDER BY name LIMIT 10`,
      [organizationId, serviceId ?? null],
    );
    return result.rows;
  }

  // Without business hours there is no slot to offer, so the menu does not
  // show an option that would lead the client nowhere.
  private async schedulingOffered(
    db: pg.PoolClient,
    organizationId: string,
    office: OrganizationSchedule,
  ) {
    if (
      !new BusinessCalendar(
        office.timezone,
        office.businessHours,
      ).isConfigured()
    )
      return false;
    return (await this.activeServices(db, organizationId)).length > 0;
  }

  private async availableSlots(
    db: pg.PoolClient,
    organizationId: string,
    office: OrganizationSchedule,
    service: SchedulableService,
  ) {
    const now = new Date();
    const horizon = new Date(now.getTime() + 21 * 24 * 60 * 60_000);
    const busy = await db.query<{ startsAt: Date; endsAt: Date }>(
      `SELECT "startsAt","endsAt" FROM "Appointment"
       WHERE "organizationId"=$1 AND status='SCHEDULED' AND "startsAt"<$2 AND "endsAt">$3`,
      [organizationId, horizon, now],
    );
    return new BusinessCalendar(office.timezone, office.businessHours)
      .slots({
        durationMinutes: service.meetingDurationMinutes,
        leadTimeHours: service.meetingLeadTimeHours,
        busy: busy.rows.map((meeting) => ({
          startsAt: new Date(meeting.startsAt),
          endsAt: new Date(meeting.endsAt),
        })),
        now,
        limit: 10,
        // Até três por dia: a lista cobre vários dias em vez de encher com
        // o primeiro dia disponível.
        maxPerDay: 3,
      })
      .map((slot) => ({
        serviceId: service.id,
        startsAt: slot.startsAt,
        durationMinutes: service.meetingDurationMinutes,
      }));
  }

  /**
   * Books the chosen slot. The offered time is revalidated here — business
   * hours, lead time and conflicts — because the client may answer an old
   * menu, and the panel books against the same organization lock.
   */
  /**
   * Reunião futura já marcada nesta conversa, se houver. Consultada em dois
   * momentos: ao pedir "Agendar consultoria", para não levar o cliente por
   * todo o funil até descobrir que já tem horário, e dentro do `book`, sob o
   * mesmo bloqueio do escritório, que é o que de fato impede reserva dupla.
   */
  private async agendamentoVivo(
    db: pg.PoolClient,
    organizationId: string,
    conversationId: string,
  ) {
    const marcado = await db.query<{
      id: string;
      startsAt: Date;
      serviceId: string | null;
    }>(
      `SELECT id,"startsAt","serviceId" FROM "Appointment"
       WHERE "organizationId"=$1 AND "conversationId"=$2 AND status='SCHEDULED' AND "endsAt">now()
       ORDER BY "startsAt" LIMIT 1`,
      [organizationId, conversationId],
    );
    if (!marcado.rowCount) return null;
    const linha = marcado.rows[0]!;
    return {
      id: linha.id,
      startsAt: new Date(linha.startsAt),
      serviceId: linha.serviceId,
    };
  }

  private avisoDeAgendamentoVivo(startsAt: Date, timezone: string) {
    return `Você já tem um horário marcado para ${formatJudicialSlot(startsAt, timezone)}. Para mudar de horário responda REMARCAR; para desmarcar, CANCELAR.`;
  }

  private async book(
    db: pg.PoolClient,
    organizationId: string,
    input: {
      serviceId: string;
      startsAt: Date;
      contactId: string;
      leadId: string;
      conversationId: string;
    },
  ) {
    const [service] = await this.activeServices(
      db,
      organizationId,
      input.serviceId,
    );
    if (!service) return schedulingUnavailable;
    const office = await this.organization(db, organizationId);
    // Same key as the panel (AppointmentRepository.acquireOrganizationLock),
    // so two bookings for the same office never race.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `appointments:${organizationId}`,
    ]);
    const marcado = await this.agendamentoVivo(
      db,
      organizationId,
      input.conversationId,
    );
    if (marcado)
      return this.avisoDeAgendamentoVivo(marcado.startsAt, office.timezone);
    const endsAt = new Date(
      input.startsAt.getTime() + service.meetingDurationMinutes * 60_000,
    );
    const calendar = new BusinessCalendar(
      office.timezone,
      office.businessHours,
    );
    if (
      !calendar.canHost(input.startsAt, endsAt) ||
      input.startsAt.getTime() <
        Date.now() + service.meetingLeadTimeHours * 60 * 60_000
    )
      return noSlots;
    const conflict = await db.query(
      `SELECT 1 FROM "Appointment"
       WHERE "organizationId"=$1 AND status='SCHEDULED' AND "startsAt"<$3 AND "endsAt">$2`,
      [organizationId, input.startsAt, endsAt],
    );
    if (conflict.rowCount) return slotTaken;
    const appointmentId = randomUUID();
    await db.query(
      `INSERT INTO "Appointment"(id,"organizationId","leadId","conversationId","contactId","serviceId",
         "startsAt","endsAt",timezone,status,source,"createdAt","updatedAt")
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'SCHEDULED','WHATSAPP',now(),now())`,
      [
        appointmentId,
        organizationId,
        input.leadId,
        input.conversationId,
        input.contactId,
        service.id,
        input.startsAt,
        endsAt,
        office.timezone,
      ],
    );
    // The panel shows which service the client asked for; an existing choice is kept.
    await db.query(
      'UPDATE "Lead" SET "serviceId"=COALESCE("serviceId",$2),"updatedAt"=now() WHERE id=$1',
      [input.leadId, service.id],
    );
    await db.query(
      `UPDATE "Conversation" SET "automationState"='MEETING_SCHEDULED',"updatedAt"=now() WHERE id=$1`,
      [input.conversationId],
    );
    await avancarFunil(db, organizationId, input.leadId, FUNIL_EM_ATENDIMENTO);
    await this.notifyTeam(db, organizationId, {
      type: 'JUDICIAL_APPOINTMENT_SCHEDULED',
      entityType: 'Appointment',
      entityId: appointmentId,
      title: `Consultoria agendada: ${service.name} — ${formatJudicialSlot(input.startsAt, office.timezone)}`,
    });
    await db.query(
      'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,NULL,$3,$4)',
      [
        randomUUID(),
        organizationId,
        'WHATSAPP_APPOINTMENT_SCHEDULED',
        appointmentId,
      ],
    );
    return formatJudicialAppointmentConfirmation({
      serviceName: service.name,
      startsAt: input.startsAt,
      timezone: office.timezone,
    });
  }

  /**
   * Move a reunião que já existe, em vez de criar outra. Revalida tudo o que
   * o `book` revalida — expediente, antecedência e conflito — porque o
   * cliente pode responder um menu de horários antigo.
   */
  private async remarcar(
    db: pg.PoolClient,
    organizationId: string,
    input: { appointmentId: string; startsAt: Date; conversationId: string },
  ) {
    const office = await this.organization(db, organizationId);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `appointments:${organizationId}`,
    ]);
    // A conversa entra na condição: um id de reunião vazado de outra conversa
    // não move nada.
    const atual = await db.query<{ serviceId: string | null; startsAt: Date }>(
      `SELECT "serviceId","startsAt" FROM "Appointment"
       WHERE id=$1 AND "organizationId"=$2 AND "conversationId"=$3
         AND status='SCHEDULED' AND "endsAt">now()`,
      [input.appointmentId, organizationId, input.conversationId],
    );
    if (!atual.rowCount) return JUDICIAL_SEM_REUNIAO;
    const [service] = atual.rows[0]!.serviceId
      ? await this.activeServices(
          db,
          organizationId,
          atual.rows[0]!.serviceId ?? undefined,
        )
      : [];
    if (!service) return schedulingUnavailable;
    const endsAt = new Date(
      input.startsAt.getTime() + service.meetingDurationMinutes * 60_000,
    );
    const calendar = new BusinessCalendar(
      office.timezone,
      office.businessHours,
    );
    if (
      !calendar.canHost(input.startsAt, endsAt) ||
      input.startsAt.getTime() <
        Date.now() + service.meetingLeadTimeHours * 60 * 60_000
    )
      return noSlots;
    const conflito = await db.query(
      `SELECT 1 FROM "Appointment"
       WHERE "organizationId"=$1 AND status='SCHEDULED' AND id<>$4
         AND "startsAt"<$3 AND "endsAt">$2`,
      [organizationId, input.startsAt, endsAt, input.appointmentId],
    );
    if (conflito.rowCount) return slotTaken;
    await db.query(
      `UPDATE "Appointment" SET "startsAt"=$2,"endsAt"=$3,"updatedAt"=now() WHERE id=$1`,
      [input.appointmentId, input.startsAt, endsAt],
    );
    await this.notifyTeam(db, organizationId, {
      type: 'JUDICIAL_APPOINTMENT_RESCHEDULED',
      entityType: 'Appointment',
      entityId: input.appointmentId,
      title: `Consultoria remarcada pelo cliente: ${service.name} — ${formatJudicialSlot(input.startsAt, office.timezone)}`,
    });
    await db.query(
      'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,NULL,$3,$4)',
      [
        randomUUID(),
        organizationId,
        'WHATSAPP_APPOINTMENT_RESCHEDULED',
        input.appointmentId,
      ],
    );
    return formatJudicialAppointmentConfirmation({
      serviceName: service.name,
      startsAt: input.startsAt,
      timezone: office.timezone,
      remarcado: true,
    });
  }

  /**
   * Desmarca a reunião do próprio cliente. Não avisa ele de volta além da
   * confirmação — quem cancelou foi ele; quem precisa saber é a equipe.
   */
  private async cancelar(
    db: pg.PoolClient,
    organizationId: string,
    conversationId: string,
  ) {
    const office = await this.organization(db, organizationId);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `appointments:${organizationId}`,
    ]);
    const marcado = await this.agendamentoVivo(
      db,
      organizationId,
      conversationId,
    );
    if (!marcado) return JUDICIAL_SEM_REUNIAO;
    await db.query(
      `UPDATE "Appointment" SET status='CANCELED',"canceledAt"=now(),
         "cancellationReason"='Cancelado pelo cliente no WhatsApp',"updatedAt"=now()
       WHERE id=$1 AND "organizationId"=$2 AND status='SCHEDULED'`,
      [marcado.id, organizationId],
    );
    // O horário volta a ser oferecido a qualquer um, inclusive a ele.
    await db.query(
      `UPDATE "Conversation" SET "automationState"='MEETING_CANCELED',"updatedAt"=now() WHERE id=$1`,
      [conversationId],
    );
    await this.notifyTeam(db, organizationId, {
      type: 'JUDICIAL_APPOINTMENT_CANCELED',
      entityType: 'Appointment',
      entityId: marcado.id,
      title: `Consultoria cancelada pelo cliente: ${formatJudicialSlot(marcado.startsAt, office.timezone)}`,
    });
    await db.query(
      'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,NULL,$3,$4)',
      [
        randomUUID(),
        organizationId,
        'WHATSAPP_APPOINTMENT_CANCELED',
        marcado.id,
      ],
    );
    return formatJudicialCancellation(marcado.startsAt, office.timezone);
  }

  /**
   * Mensagem que não chegou ao cliente vira alerta com link para o processo,
   * onde o advogado decide o contato manual (entrega 010). Vai para quem
   * aprovou o aviso e para o responsável pelo processo; sem nenhum dos dois,
   * para a equipe. Template ausente continua avisando todos: é configuração
   * da conexão. Sem processo ligado (resposta de menu), só o template avisa.
   */
  private async alertUndelivered(
    db: pg.PoolClient,
    org: string,
    deliveryId: string,
    status: string,
  ) {
    const found = await db.query<{
      case_id: string | null;
      process_number: string | null;
      approved_by: string | null;
      assigned_lawyer_id: string | null;
    }>(
      `SELECT k.id AS case_id, k.process_number, d.approved_by, k.assigned_lawyer_id
       FROM judicial.deliveries d
       LEFT JOIN judicial.grants g ON g.id=d.grant_id AND g.organization_id=d.organization_id
       LEFT JOIN judicial.cases k ON k.organization_id=d.organization_id
         AND k.id=COALESCE(d.case_id, g.case_id)
       WHERE d.organization_id=$1 AND d.id=$2`,
      [org, deliveryId],
    );
    const row = found.rows[0];
    const caseId = row?.case_id ?? null;
    const entity = caseId
      ? { entityType: 'JUDICIAL_CASE', entityId: caseId }
      : { entityType: 'JUDICIAL_DELIVERY', entityId: deliveryId };
    if (status === 'BLOCKED') {
      await this.notifyTeam(db, org, {
        type: 'JUDICIAL_WHATSAPP_TEMPLATE_REQUIRED',
        ...entity,
        title: caseId
          ? `Mensagem ao cliente do processo ${row!.process_number} bloqueada: o WhatsApp exige template Meta aprovado`
          : 'Resposta jurídica exige template Meta aprovado',
      });
      return;
    }
    if (!caseId) return;
    const title =
      status === 'FAILED'
        ? `O WhatsApp não entregou a mensagem ao cliente do processo ${row!.process_number}. Faça o contato manualmente.`
        : `Envio incerto ao cliente do processo ${row!.process_number}. Confira no WhatsApp e, se preciso, faça o contato manualmente.`;
    const recipients = await db.query<{ id: string }>(
      `SELECT id FROM "User"
       WHERE "organizationId"=$1 AND "isActive"=true AND id=ANY($2::uuid[])`,
      [
        org,
        [row!.approved_by, row!.assigned_lawyer_id].filter((id): id is string =>
          Boolean(id),
        ),
      ],
    );
    if (!recipients.rowCount) {
      await this.notifyTeam(db, org, {
        type: 'JUDICIAL_DELIVERY_NOT_DELIVERED',
        ...entity,
        title,
      });
      return;
    }
    for (const user of recipients.rows)
      await db.query(
        `INSERT INTO "Notification"(id,"organizationId","userId",type,"entityType","entityId",title,"createdAt")
         VALUES($1,$2,$3,'JUDICIAL_DELIVERY_NOT_DELIVERED',$4,$5,$6,now())`,
        [randomUUID(), org, user.id, entity.entityType, entity.entityId, title],
      );
  }

  /**
   * Registra na conversa que o cliente precisa de uma pessoa e avisa a
   * equipe. Uma vez por 24 horas: quem insiste não gera vinte alertas, e a
   * marca é o que faz o texto livre seguinte esperar por alguém em vez de
   * receber o menu de novo.
   */
  private async pedirEquipe(
    db: pg.PoolClient,
    organizationId: string,
    crm: { leadId: string; conversationId: string },
    pedido: { reason: string; type: string; title: string },
  ) {
    // Pedir atendimento é o cliente saindo de "só chegou": o funil anda,
    // mesmo quando o alerta é abafado pela janela de 24 horas.
    await avancarFunil(db, organizationId, crm.leadId, FUNIL_EM_ATENDIMENTO);
    const requested = await db.query(
      `UPDATE "Conversation" SET "humanRequestedAt"=now(),"humanRequestReason"=$2,
         "automationState"='WAITING_HUMAN',"updatedAt"=now()
       WHERE id=$1 AND ("humanRequestedAt" IS NULL OR "humanRequestedAt"<=now()-interval '24 hours')
       RETURNING id`,
      [crm.conversationId, pedido.reason],
    );
    if (!requested.rowCount) return;
    await this.notifyTeam(db, organizationId, {
      type: pedido.type,
      entityType: 'Conversation',
      entityId: crm.conversationId,
      title: pedido.title,
    });
  }

  private async notifyTeam(
    db: pg.PoolClient,
    organizationId: string,
    notification: {
      type: string;
      entityType: string;
      entityId: string;
      title: string;
    },
  ) {
    const users = await db.query(
      'SELECT id FROM "User" WHERE "organizationId"=$1 AND "isActive"=true',
      [organizationId],
    );
    for (const user of users.rows)
      await db.query(
        `INSERT INTO "Notification"(id,"organizationId","userId",type,"entityType","entityId",title,"createdAt")
         VALUES($1,$2,$3,$4,$5,$6,$7,now())`,
        [
          randomUUID(),
          organizationId,
          user.id,
          notification.type,
          notification.entityType,
          notification.entityId,
          notification.title,
        ],
      );
  }

  /**
   * Opt-in de atendimento do contato que escreveu para o escritório.
   *
   * Regra de `docs/uazapi.md`: "o primeiro contato iniciado pelo próprio
   * usuário registra um opt-in de SERVICE, com o identificador da mensagem
   * como evidência". Sem esse registro, o painel recusa a resposta digitada
   * por uma pessoa com `WHATSAPP_CONSENT_REQUIRED` — as respostas automáticas
   * nunca passaram por aqui, e por isso a falta não aparecia.
   *
   * Grava só quando não há concessão mais nova que a última revogação: depois
   * de um opt-out, mensagem comum não reativa o contato (guardrails 3.4).
   * O histórico é imutável, então nada é atualizado, só acrescentado.
   */
  private async registerServiceConsent(
    db: pg.PoolClient,
    input: { organizationId: string; contactId: string; evidence: string },
  ) {
    const ultimo = await db.query<{ action: string }>(
      `SELECT action FROM "WhatsAppConsent"
        WHERE "organizationId"=$1 AND "contactId"=$2
        ORDER BY "occurredAt" DESC, "createdAt" DESC LIMIT 1`,
      [input.organizationId, input.contactId],
    );
    if (ultimo.rows[0]?.action === 'GRANTED') return;
    if (ultimo.rowCount) return; // revogado: só INICIAR ou opt-in administrativo
    await db.query(
      `INSERT INTO "WhatsAppConsent"(id,"organizationId","contactId",action,source,
         categories,evidence,"occurredAt","createdAt")
       VALUES($1,$2,$3,'GRANTED','WHATSAPP_USER_INITIATED',
         ARRAY['SERVICE']::"WhatsAppConsentCategory"[],$4,now(),now())`,
      [
        randomUUID(),
        input.organizationId,
        input.contactId,
        `provider-message:${input.evidence}`,
      ],
    );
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
    // Cliente já cadastrado noutra forma do mesmo número (ver
    // contactPhoneVariants) é o mesmo cliente: reaproveita o cadastro em vez
    // de abrir um segundo, que deixaria o vínculo aprovado num contato e a
    // conversa noutro. Empate resolve pelo telefone exato.
    const known = await db.query(
      `SELECT id FROM "Contact"
       WHERE "organizationId"=$1 AND phone=ANY($2::text[])
       ORDER BY (phone=$3) DESC, "createdAt" LIMIT 1`,
      [input.organizationId, contactPhoneVariants(input.phone), input.phone],
    );
    const contactId = randomUUID();
    const contact = known.rowCount
      ? await db.query(
          `UPDATE "Contact" SET name=COALESCE(name,$2),"updatedAt"=now()
           WHERE id=$1 RETURNING id`,
          [known.rows[0].id, input.name ?? null],
        )
      : await db.query(
          `INSERT INTO "Contact"(id,"organizationId",phone,name,"createdAt","updatedAt")
           VALUES($1,$2,$3,$4,now(),now())
           ON CONFLICT("organizationId",phone) DO UPDATE SET
             name=COALESCE("Contact".name,EXCLUDED.name),"updatedAt"=now()
           RETURNING id`,
          [contactId, input.organizationId, input.phone, input.name ?? null],
        );
    const resolvedContactId: string = contact.rows[0].id;
    await this.registerServiceConsent(db, {
      organizationId: input.organizationId,
      contactId: resolvedContactId,
      evidence: input.externalId,
    });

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
      // As mesmas quatro etapas do bootstrap-office.ts. Criar só a primeira
      // deixava o funil sem para onde andar em escritório que nasceu por
      // aqui, e o lead ficava em "Novo contato" para sempre.
      for (const [position, name, isFinal] of [
        [0, 'Novo contato', false],
        [1, 'Em atendimento', false],
        [2, 'Cliente', false],
        [3, 'Encerrado', true],
      ] as const)
        await db.query(
          `INSERT INTO "PipelineStage"(id,"organizationId","pipelineId",name,position,"isFinal","createdAt","updatedAt")
           VALUES($1,$2,$3,$4,$5,$6,now(),now())
           ON CONFLICT("pipelineId",name) DO NOTHING`,
          [
            randomUUID(),
            input.organizationId,
            pipeline.rows[0].id,
            name,
            position,
            isFinal,
          ],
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
      /** Resposta do painel: a mensagem já existe e é esta que muda. */
      crmMessageId?: string | null;
    },
  ) {
    const status = input.providerMessageId ? 'SENT' : 'FAILED';
    if (input.crmMessageId) {
      const atualizada = await db.query(
        `UPDATE "Message" SET status=$3::"MessageStatus","providerMessageId"=$4,
           "sentAt"=CASE WHEN $3='SENT' THEN now() ELSE "sentAt" END,
           "failedAt"=CASE WHEN $3='FAILED' THEN now() END,"failureCode"=$5
         WHERE "organizationId"=$1 AND id=$2
         RETURNING "conversationId"`,
        [
          input.organizationId,
          input.crmMessageId,
          status,
          input.providerMessageId,
          input.failureCode,
        ],
      );
      const conversationId = atualizada.rows[0]?.conversationId;
      if (conversationId)
        await db.query(
          `UPDATE "Conversation" SET "lastMessageAt"=now(),"updatedAt"=now() WHERE id=$1`,
          [conversationId],
        );
      return;
    }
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
    const rawPayload = input.interactive
      ? JSON.stringify({
          kind: 'choice',
          options: input.interactive.options,
          presentation: input.interactive.presentation ?? 'button',
          footer: input.interactive.footer,
          listButton: input.interactive.listButton,
        })
      : null;
    // Reenvio pelo painel reaproveita a mesma entrega: atualiza a mensagem
    // que ficou como falha em vez de abrir outra na conversa.
    const resent = await db.query(
      `UPDATE "Message" SET status=$3::"MessageStatus","providerMessageId"=$4,
         content=$5,"rawPayload"=$6::jsonb,
         "sentAt"=CASE WHEN $3='SENT' THEN now() ELSE "sentAt" END,
         "failedAt"=CASE WHEN $3='FAILED' THEN now() END,"failureCode"=$7
       WHERE "organizationId"=$1 AND "clientMessageId"=$2 AND status='FAILED'`,
      [
        input.organizationId,
        input.deliveryId,
        status,
        input.providerMessageId,
        input.text,
        rawPayload,
        input.failureCode,
      ],
    );
    // Same shape as the Contábil qualification engine uses for choice messages.
    if (!resent.rowCount)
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
          rawPayload,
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
          'SELECT g.id FROM judicial.grants g JOIN "Contact" c ON c.id=g.contact_id AND c."organizationId"=g.organization_id WHERE g.organization_id=$1 AND g.id=$2 AND g.revoked_at IS NULL AND c.phone=g.verified_phone AND c.phone=ANY($3::text[]) AND c."optedOutAt" IS NULL FOR UPDATE OF g,c',
          [org, delivery.grant_id, contactPhoneVariants(delivery.phone)],
        );
        authorized = grant.rowCount === 1;
      } else {
        const contact = await db.query(
          'SELECT "optedOutAt" FROM "Contact" WHERE "organizationId"=$1 AND phone=ANY($2::text[]) FOR UPDATE',
          [org, contactPhoneVariants(delivery.phone)],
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
          'SELECT q.status,s.snapshot,s.comparison,(SELECT timezone FROM "Organization" WHERE id=$2) AS timezone FROM judicial.queries q LEFT JOIN judicial.snapshots s ON s.query_id=q.id AND s.organization_id=q.organization_id WHERE q.id=$1 AND q.organization_id=$2 AND q.grant_id=$3',
          [delivery.query_id, org, delivery.grant_id],
        );
        const resultRow = result.rows[0];
        if (resultRow?.status === 'COMPLETED' && resultRow.snapshot)
          // O horário da consulta é lido pelo cliente, então sai no fuso do
          // escritório e não no do servidor.
          message = formatJudicialSummary(
            resultRow.snapshot,
            resultRow.comparison,
            resultRow.timezone ?? undefined,
          );
        else if (resultRow?.status === 'FAILED')
          // Guardrails 3.4: falha de consulta não é ausência de novidades, e
          // o texto precisa dizer isso com todas as letras.
          message =
            'Não consegui concluir a consulta ao sistema do tribunal agora. Isso não quer dizer que não houve novidade no seu processo — quer dizer que não consegui ver. Tente de novo mais tarde ou responda FALAR COM A EQUIPE.';
        else {
          await db.query(
            "UPDATE judicial.deliveries SET status='CANCELED',finished_at=now() WHERE id=$1",
            [delivery.id],
          );
          return;
        }
      }
      // A janela de 24 horas conta da última mensagem do cliente. A resposta
      // automática nasce junto com ela; o aviso de atualização e a resposta
      // digitada no painel partem do escritório, então precisam olhar para
      // trás, para a última mensagem recebida daquele número.
      let receivedAt = new Date(delivery.created_at);
      if (['CASE_UPDATE_NOTICE', 'PANEL_REPLY'].includes(delivery.kind)) {
        const last = await db.query<{ at: Date | string | null }>(
          'SELECT max(created_at) AS at FROM judicial.inbound WHERE organization_id=$1 AND phone=ANY($2::text[])',
          [org, contactPhoneVariants(delivery.phone)],
        );
        const at = last.rows[0]?.at;
        receivedAt = at ? new Date(at) : new Date(0);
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
          receivedAt,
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
            kind: delivery.kind,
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
        crmMessageId: delivery.crm_message_id ?? null,
      });
      if (status !== 'ACCEPTED')
        await this.alertUndelivered(db, org, delivery.id, status);
      await db.query(
        'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,NULL,$3,$4)',
        [randomUUID(), org, `WHATSAPP_${status}`, delivery.id],
      );
    });
    return true;
  }
  /**
   * Devolve uma entrega parada à fila de envio. O worker revalida concessão,
   * opt-out e janela de 24 horas antes de tentar de novo, então aqui só o
   * estado muda. Envio incerto (UNKNOWN) exige confirmação explícita de quem
   * clicou: pode ter chegado ao cliente (guardrails 3.4, que proíbe repetir
   * sozinho, não repetir por decisão humana registrada).
   */
  async retryDelivery(
    org: string,
    actor: string,
    deliveryId: string,
    options: { confirmUncertain?: boolean } = {},
  ) {
    return this.transaction(async (db) => {
      const current = await db.query(
        'SELECT id,status,kind,communication_id,grant_id FROM judicial.deliveries WHERE organization_id=$1 AND id=$2 FOR UPDATE',
        [org, deliveryId],
      );
      if (!current.rowCount) throw new Error('DELIVERY_NOT_FOUND');
      const delivery = current.rows[0];
      if (!['BLOCKED', 'FAILED', 'UNKNOWN'].includes(delivery.status))
        throw new Error('DELIVERY_NOT_RETRYABLE');
      if (delivery.status === 'UNKNOWN' && !options.confirmUncertain)
        throw new Error('DELIVERY_UNCERTAIN_NOT_CONFIRMED');
      // O índice deliveries_case_notice_active só conta aviso vivo. Se o
      // advogado já aprovou outro aviso para a mesma intimação, reenviar o
      // antigo duplicaria a mensagem.
      if (delivery.kind === 'CASE_UPDATE_NOTICE') {
        const live = await db.query(
          "SELECT id FROM judicial.deliveries WHERE organization_id=$1 AND kind='CASE_UPDATE_NOTICE' AND communication_id=$2 AND grant_id=$3 AND status NOT IN ('CANCELED','BLOCKED','FAILED')",
          [org, delivery.communication_id, delivery.grant_id],
        );
        if (live.rowCount) throw new Error('DELIVERY_NOTICE_SUPERSEDED');
      }
      await db.query(
        "UPDATE judicial.deliveries SET status='PENDING',started_at=NULL,finished_at=NULL,failure_code=NULL,provider_message_id=NULL WHERE id=$1",
        [deliveryId],
      );
      await db.query(
        'INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id) VALUES($1,$2,$3,$4,$5)',
        [randomUUID(), org, actor, 'WHATSAPP_REQUEUED', deliveryId],
      );
      return { requeued: true, kind: delivery.kind as string };
    });
  }
  async listDeliveries(org: string) {
    return (
      await this.store.pool.query(
        'SELECT id,query_id,kind,status,failure_code,created_at,started_at,finished_at FROM judicial.deliveries WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 100',
        [org],
      )
    ).rows;
  }
}
