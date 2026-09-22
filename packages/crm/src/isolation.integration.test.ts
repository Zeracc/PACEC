import { randomUUID } from 'node:crypto';

import type { PasswordService } from '@pacec/juridico-auth';
import { testDatabaseUrl } from '@pacec/juridico-database/test-database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

// O CRM é Prisma, não SQL cru: PGlite não reproduz o planner nem as
// constraints reais (guardrails 6.1). Estes testes rodam contra o
// banco de testes do Jurídico (pacec_juridico_test, no container
// pacec-postgres-test), preparado por `bun run juridico:db:test:deploy`.
process.env.DATABASE_URL = testDatabaseUrl();

const { disconnectPrisma, getPrismaClient } =
  await import('@pacec/juridico-database');
const { LeadsService } = await import('./leads/leads.service.js');
const { ConversationsService } =
  await import('./conversations/conversations.service.js');
const { DashboardService } = await import('./dashboard/dashboard.service.js');
const { NotificationsService } =
  await import('./notifications/notifications.service.js');
const { CrmSettingsService } = await import('./settings/settings.service.js');
const { UsersService } = await import('./users/users.service.js');
const { AppointmentsService } =
  await import('./appointments/appointments.service.js');
// PasswordService entra só como tipo, e o valor é um substituto: o hash só é
// usado por users.create, que estes testes não exercitam. O substituto falha
// alto se alguém passar por ele sem perceber, em vez de gastar scrypt à toa.
const passwords: PasswordService = {
  hash: () =>
    Promise.reject(new Error('PASSWORD_HASH_NAO_USADO_NESTES_TESTES')),
  verify: () =>
    Promise.reject(new Error('PASSWORD_VERIFY_NAO_USADO_NESTES_TESTES')),
};

const leads = new LeadsService();
const conversations = new ConversationsService();
const dashboard = new DashboardService();
const notifications = new NotificationsService();
const settings = new CrmSettingsService();
const users = new UsersService(passwords);
// O construtor tem AppointmentSchedulingService como padrão, então não
// precisa do container do Nest.
const appointments = new AppointmentsService();

/** Marca das organizações criadas aqui, para limpar sem tocar noutro dado. */
const slugPrefix = `crm-isolation-${randomUUID().slice(0, 8)}`;

type Office = {
  organizationId: string;
  userId: string;
  /** Segundo usuário: alvo de update/deactivate sem mexer no dono da sessão. */
  colleagueId: string;
  contactId: string;
  serviceId: string;
  pipelineId: string;
  firstStageId: string;
  secondStageId: string;
  leadId: string;
  conversationId: string;
  appointmentId: string;
  notificationId: string;
  session: {
    id: string;
    organizationId: string;
    role: 'OWNER';
    sessionId: string;
    email: string;
    name: string;
  };
};

/** Cria um escritório completo: usuário, contato, funil, lead, conversa e aviso. */
async function seedOffice(label: string): Promise<Office> {
  const prisma = getPrismaClient();
  const organization = await prisma.organization.create({
    data: { name: `Escritório ${label}`, slug: `${slugPrefix}-${label}` },
  });
  const user = await prisma.user.create({
    data: {
      organizationId: organization.id,
      email: `${slugPrefix}-${label}@exemplo.test`,
      name: `Advogado ${label}`,
      passwordHash: 'hash-de-teste',
      role: 'OWNER',
    },
  });
  const colleague = await prisma.user.create({
    data: {
      organizationId: organization.id,
      email: `${slugPrefix}-${label}-colega@exemplo.test`,
      name: `Colega ${label}`,
      passwordHash: 'hash-de-teste',
      role: 'AGENT',
    },
  });
  const contact = await prisma.contact.create({
    data: {
      organizationId: organization.id,
      phone: `+5531900000${label === 'a' ? '001' : '002'}`,
      name: `Cliente ${label}`,
    },
  });
  const service = await prisma.service.create({
    data: {
      organizationId: organization.id,
      name: 'Consultoria jurídica',
      requiresMeeting: true,
    },
  });
  const pipeline = await prisma.pipeline.create({
    data: {
      organizationId: organization.id,
      name: 'Atendimento jurídico',
      isDefault: true,
    },
  });
  const firstStage = await prisma.pipelineStage.create({
    data: {
      organizationId: organization.id,
      pipelineId: pipeline.id,
      name: 'Novo contato',
      position: 0,
    },
  });
  const secondStage = await prisma.pipelineStage.create({
    data: {
      organizationId: organization.id,
      pipelineId: pipeline.id,
      name: 'Em análise',
      position: 1,
    },
  });
  const lead = await prisma.lead.create({
    data: {
      organizationId: organization.id,
      contactId: contact.id,
      serviceId: service.id,
      pipelineStageId: firstStage.id,
      status: 'NEW',
      source: 'WHATSAPP',
    },
  });
  const conversation = await prisma.conversation.create({
    data: {
      organizationId: organization.id,
      contactId: contact.id,
      leadId: lead.id,
      status: 'OPEN',
      lastMessageAt: new Date(),
    },
  });
  // Reunião marcada direto no banco: o objetivo aqui é o isolamento e os
  // cenários 9 e 10, não o motor de agendamento (coberto em store.test).
  const startsAt = new Date(Date.now() + 24 * 60 * 60_000);
  const appointment = await prisma.appointment.create({
    data: {
      organizationId: organization.id,
      leadId: lead.id,
      conversationId: conversation.id,
      contactId: contact.id,
      serviceId: service.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 60 * 60_000),
      timezone: 'America/Sao_Paulo',
      status: 'SCHEDULED',
      source: 'PANEL',
    },
  });
  const notification = await prisma.notification.create({
    data: {
      organizationId: organization.id,
      userId: user.id,
      type: 'JUDICIAL_TEAM_REQUESTED',
      entityType: 'Conversation',
      entityId: conversation.id,
      title: `Aviso do escritório ${label}`,
    },
  });
  return {
    organizationId: organization.id,
    userId: user.id,
    colleagueId: colleague.id,
    contactId: contact.id,
    serviceId: service.id,
    pipelineId: pipeline.id,
    firstStageId: firstStage.id,
    secondStageId: secondStage.id,
    leadId: lead.id,
    conversationId: conversation.id,
    appointmentId: appointment.id,
    notificationId: notification.id,
    session: {
      id: user.id,
      organizationId: organization.id,
      role: 'OWNER',
      sessionId: randomUUID(),
      email: `${slugPrefix}-${label}@exemplo.test`,
      name: `Advogado ${label}`,
    },
  };
}

/** Remove na ordem das dependências: Lead→Contact e Lead→Stage são RESTRICT. */
async function cleanup() {
  const prisma = getPrismaClient();
  const organizations = await prisma.organization.findMany({
    where: { slug: { startsWith: slugPrefix } },
    select: { id: true },
  });
  const organizationId = { in: organizations.map((row) => row.id) };
  // Ordem das dependências: Appointment→Contact/Service e Lead→Contact/Stage
  // são RESTRICT. LeadHistory, AuditLog e FollowUp entram porque os próprios
  // serviços gravam neles durante os testes.
  await prisma.$executeRawUnsafe(
    'DELETE FROM judicial.deliveries WHERE organization_id = ANY($1::uuid[])',
    organizations.map((row) => row.id),
  );
  await prisma.followUp.deleteMany({ where: { organizationId } });
  await prisma.outboxMessage.deleteMany({ where: { organizationId } });
  await prisma.appointment.deleteMany({ where: { organizationId } });
  await prisma.notification.deleteMany({ where: { organizationId } });
  await prisma.leadHistory.deleteMany({ where: { organizationId } });
  await prisma.auditLog.deleteMany({ where: { organizationId } });
  await prisma.conversation.deleteMany({ where: { organizationId } });
  await prisma.lead.deleteMany({ where: { organizationId } });
  await prisma.service.deleteMany({ where: { organizationId } });
  await prisma.pipelineStage.deleteMany({ where: { organizationId } });
  await prisma.pipeline.deleteMany({ where: { organizationId } });
  await prisma.whatsAppConsent.deleteMany({ where: { organizationId } });
  await prisma.whatsAppInstance.deleteMany({ where: { organizationId } });
  await prisma.contact.deleteMany({ where: { organizationId } });
  await prisma.user.deleteMany({ where: { organizationId } });
  await prisma.organization.deleteMany({ where: { id: organizationId } });
}

/**
 * Verificação explícita em vez de `expect(...).rejects.toThrow()`: o matcher
 * do bun:test pendura indefinidamente com as exceções do Nest neste arquivo
 * (confirmado isolando `users.update`, que rejeita normalmente fora do
 * runner). Aqui o controle do fluxo é nosso e a falha é legível.
 */
async function expectRejection(promise: Promise<unknown>, message?: string) {
  try {
    await promise;
  } catch (error) {
    if (message) expect((error as Error).message).toContain(message);
    return;
  }
  throw new Error(
    `Esperava rejeição${message ? ` com "${message}"` : ''}, mas a chamada foi concluída — o escopo por escritório não barrou.`,
  );
}

let officeA: Office;
let officeB: Office;

beforeAll(async () => {
  await cleanup();
  officeA = await seedOffice('a');
  officeB = await seedOffice('b');
});

afterAll(async () => {
  await cleanup();
  await disconnectPrisma();
});

describe('CRM: separação de dados entre escritórios', () => {
  test('listagens não devolvem registro de outro escritório', async () => {
    const leadPage = await leads.list(officeA.session, {});
    expect(leadPage.total).toBe(1);
    expect(leadPage.items.map((item) => item.id)).toEqual([officeA.leadId]);

    const conversationPage = await conversations.list(officeA.session, {});
    expect(conversationPage.pagination.total).toBe(1);
    expect(conversationPage.items.map((item) => item.id)).toEqual([
      officeA.conversationId,
    ]);

    const inbox = (await notifications.list(officeA.session)) as {
      id: string;
    }[];
    expect(inbox.map((item) => item.id)).toEqual([officeA.notificationId]);

    const pipelines = (await settings.listPipelines(officeA.session)) as {
      id: string;
    }[];
    expect(pipelines.map((item) => item.id)).toEqual([officeA.pipelineId]);
  });

  test('leitura por id recusa registro de outro escritório', async () => {
    await expectRejection(
      leads.details(officeA.session, officeB.leadId),
      'Lead not found.',
    );
    await expectRejection(
      conversations.details(officeA.session, officeB.conversationId),
    );
  });

  test('mover lead recusa o lead e a etapa do outro escritório', async () => {
    // Lead alheio, etapa própria.
    await expectRejection(
      leads.move(officeA.session, officeB.leadId, officeA.secondStageId),
      'Lead or stage not found.',
    );
    // Lead próprio, etapa alheia: impede empurrar o lead para o funil do outro.
    await expectRejection(
      leads.move(officeA.session, officeA.leadId, officeB.secondStageId),
      'Lead or stage not found.',
    );

    const untouched = await getPrismaClient().lead.findUniqueOrThrow({
      where: { id: officeB.leadId },
      select: { pipelineStageId: true },
    });
    expect(untouched.pipelineStageId).toBe(officeB.firstStageId);
  });

  test('ganho/perda e responsável não alcançam o outro escritório', async () => {
    await expectRejection(
      leads.outcome(officeA.session, officeB.leadId, 'WON'),
      'Lead not found.',
    );
    // Responsável de outro escritório não pode ficar dono de um lead daqui.
    await expectRejection(
      leads.assign(officeA.session, officeA.leadId, officeB.userId),
      'Owner must be an active user.',
    );

    const alheio = await getPrismaClient().lead.findUniqueOrThrow({
      where: { id: officeB.leadId },
      select: { status: true, wonAt: true },
    });
    expect(alheio.status).toBe('NEW');
    expect(alheio.wonAt).toBeNull();
  });

  test('assumir conversa alheia é recusado', async () => {
    await expectRejection(
      conversations.assume(officeA.session, officeB.conversationId),
    );

    const alheia = await getPrismaClient().conversation.findUniqueOrThrow({
      where: { id: officeB.conversationId },
      select: { assignedUserId: true },
    });
    expect(alheia.assignedUserId).toBeNull();
  });

  test('marcar aviso alheio como lido é recusado', async () => {
    await expectRejection(
      notifications.markRead(officeA.session, officeB.notificationId),
    );

    const alheio = await getPrismaClient().notification.findUniqueOrThrow({
      where: { id: officeB.notificationId },
      select: { readAt: true },
    });
    expect(alheio.readAt).toBeNull();
  });

  test('Equipe: lista, edição e desativação param no próprio escritório', async () => {
    const team = await users.list(officeA.session);
    expect(team.map((member) => member.id).sort()).toEqual(
      [officeA.userId, officeA.colleagueId].sort(),
    );

    await expectRejection(
      users.update(officeA.session, officeB.colleagueId, { role: 'VIEWER' }),
      'User not found.',
    );
    await expectRejection(
      users.deactivate(officeA.session, officeB.colleagueId),
      'User not found.',
    );

    const alheio = await getPrismaClient().user.findUniqueOrThrow({
      where: { id: officeB.colleagueId },
      select: { role: true, isActive: true },
    });
    expect(alheio.role).toBe('AGENT');
    expect(alheio.isActive).toBe(true);
  });

  test('Agenda: reunião alheia não é lida nem alterada', async () => {
    const agenda = (await appointments.list(officeA.session, {})) as {
      id: string;
    }[];
    expect(agenda.map((item) => item.id)).toEqual([officeA.appointmentId]);

    await expectRejection(
      appointments.cancel(officeA.session, officeB.appointmentId, 'teste'),
      'Appointment not found.',
    );
    await expectRejection(
      appointments.complete(officeA.session, officeB.appointmentId, {
        status: 'COMPLETED',
      }),
      'Appointment not found.',
    );
    await expectRejection(
      appointments.assign(
        officeA.session,
        officeA.appointmentId,
        officeB.colleagueId,
      ),
      'Assigned user not found.',
    );

    const alheia = await getPrismaClient().appointment.findUniqueOrThrow({
      where: { id: officeB.appointmentId },
      select: { status: true, canceledAt: true, assignedUserId: true },
    });
    expect(alheia.status).toBe('SCHEDULED');
    expect(alheia.canceledAt).toBeNull();
    expect(alheia.assignedUserId).toBeNull();
  });

  // Roteiro de homologação, cenário 10: a equipe conclui ou cancela a reunião
  // e o resultado fica registrado.
  test('equipe conclui a própria reunião e o histórico registra', async () => {
    await appointments.complete(officeA.session, officeA.appointmentId, {
      status: 'COMPLETED',
      summary: 'Reunião de teste concluída.',
    });

    const prisma = getPrismaClient();
    const concluida = await prisma.appointment.findUniqueOrThrow({
      where: { id: officeA.appointmentId },
      select: { status: true, completedAt: true },
    });
    expect(concluida.status).toBe('COMPLETED');
    expect(concluida.completedAt).not.toBeNull();

    const auditoria = await prisma.auditLog.findMany({
      where: {
        organizationId: officeA.organizationId,
        entityId: officeA.appointmentId,
      },
      select: { action: true },
    });
    expect(auditoria.length).toBeGreaterThan(0);

    // A reunião do outro escritório continua intocada.
    const alheia = await prisma.appointment.findUniqueOrThrow({
      where: { id: officeB.appointmentId },
      select: { status: true },
    });
    expect(alheia.status).toBe('SCHEDULED');
  });

  test('equipe cancela a própria reunião', async () => {
    await appointments.cancel(
      officeB.session,
      officeB.appointmentId,
      'cliente desmarcou',
    );

    const cancelada = await getPrismaClient().appointment.findUniqueOrThrow({
      where: { id: officeB.appointmentId },
      select: { status: true, canceledAt: true, cancellationReason: true },
    });
    expect(cancelada.status).toBe('CANCELED');
    expect(cancelada.canceledAt).not.toBeNull();
    expect(cancelada.cancellationReason).toBe('cliente desmarcou');
  });

  test('indicadores contam apenas o próprio escritório', async () => {
    const funnel = (await dashboard.funnel(officeA.session, {})) as {
      stages: { id: string; count: number }[];
      total: number;
    };
    // Cada escritório tem exatamente 1 lead e 2 etapas: um vazamento faria
    // o total virar 2 e trazer as etapas do outro funil.
    expect(funnel.total).toBe(1);
    expect(funnel.stages.map((stage) => stage.id).sort()).toEqual(
      [officeA.firstStageId, officeA.secondStageId].sort(),
    );

    const summary = (await dashboard.summary(officeA.session, {})) as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(summary)).not.toContain(officeB.leadId);
    expect(JSON.stringify(summary)).not.toContain(officeB.contactId);
  });
});

// A outbox é a fila do worker do Contábil, que não roda no Jurídico
// (guardrails 3.3). Evento gravado ali nunca é lido e só acumula: eram 56
// parados no banco jurídico em 22/09/2026 (entrega 018).
describe('CRM: nada vai para a outbox do Contábil', () => {
  test('mover, atribuir, encerrar e desqualificar não gravam evento', async () => {
    const prisma = getPrismaClient();
    const antes = await prisma.outboxMessage.count({
      where: { organizationId: officeA.organizationId },
    });

    await leads.move(officeA.session, officeA.leadId, officeA.secondStageId);
    await leads.assign(officeA.session, officeA.leadId, officeA.colleagueId);
    await leads.outcome(officeA.session, officeA.leadId, 'LOST', 'sem retorno');
    await conversations.disqualify(
      officeA.session,
      officeA.conversationId,
      'fora do escopo do escritório',
    );

    const depois = await prisma.outboxMessage.count({
      where: { organizationId: officeA.organizationId },
    });
    expect(depois - antes).toBe(0);
  });
});

// Resposta digitada na tela Conversas. Antes ia para a OutboxMessage, a fila
// do worker do Contábil, que não roda no Jurídico: ficava "na fila" para
// sempre (problemas-recorrentes, item 14; entrega 019).
describe('CRM: resposta pelo painel entra na fila do Jurídico', () => {
  test('cria entrega PANEL_REPLY ligada à mensagem, e nada na outbox', async () => {
    const prisma = getPrismaClient();
    const externalInstanceId = `instancia-${randomUUID().slice(0, 8)}`;
    const instance = await prisma.whatsAppInstance.create({
      data: {
        organizationId: officeA.organizationId,
        provider: 'UAZAPI',
        externalInstanceId,
        displayName: 'Conexão do escritório',
        isActive: true,
      },
    });
    await prisma.conversation.update({
      where: { id: officeA.conversationId },
      data: { whatsappInstanceId: instance.id },
    });
    // O envio exige consentimento e uma mensagem do cliente nas últimas 24h.
    await prisma.whatsAppConsent.create({
      data: {
        organizationId: officeA.organizationId,
        contactId: officeA.contactId,
        action: 'GRANTED',
        source: 'WHATSAPP',
        occurredAt: new Date(Date.now() - 60 * 60_000),
      },
    });
    await prisma.message.create({
      data: {
        organizationId: officeA.organizationId,
        conversationId: officeA.conversationId,
        whatsappInstanceId: instance.id,
        direction: 'INBOUND',
        type: 'TEXT',
        status: 'DELIVERED',
        content: 'Bom dia, tudo bem?',
      },
    });

    const enviada = await conversations.sendMessage(
      officeA.session,
      officeA.conversationId,
      { text: 'Bom dia! Já verifico o seu processo.' },
    );

    const entregas = await prisma.$queryRawUnsafe<
      { kind: string; status: string; phone: string; approved_by: string }[]
    >(
      `SELECT kind, status, phone, approved_by FROM judicial.deliveries
        WHERE organization_id = $1::uuid AND crm_message_id = $2::uuid`,
      officeA.organizationId,
      enviada.id,
    );
    expect(entregas).toHaveLength(1);
    expect(entregas[0]).toMatchObject({
      kind: 'PANEL_REPLY',
      status: 'PENDING',
      approved_by: officeA.userId,
    });

    expect(
      await prisma.outboxMessage.count({
        where: { organizationId: officeA.organizationId },
      }),
    ).toBe(0);
  });

  test('tentar de novo devolve a falha à fila, mas nunca o envio incerto', async () => {
    const prisma = getPrismaClient();
    const mensagem = await prisma.message.findFirstOrThrow({
      where: {
        organizationId: officeA.organizationId,
        direction: 'OUTBOUND',
        createdByUserId: officeA.userId,
      },
      orderBy: { createdAt: 'desc' },
    });

    async function situar(status: string) {
      await prisma.$executeRawUnsafe(
        `UPDATE judicial.deliveries SET status=$3, finished_at=now()
          WHERE organization_id=$1::uuid AND crm_message_id=$2::uuid`,
        officeA.organizationId,
        mensagem.id,
        status,
      );
      await prisma.message.update({
        where: { id: mensagem.id },
        data: { status: 'FAILED' },
      });
    }
    async function situacaoDaEntrega() {
      const linhas = await prisma.$queryRawUnsafe<{ status: string }[]>(
        `SELECT status FROM judicial.deliveries
          WHERE organization_id=$1::uuid AND crm_message_id=$2::uuid`,
        officeA.organizationId,
        mensagem.id,
      );
      return linhas[0]!.status;
    }

    // Envio incerto pode ter chegado ao cliente: repetir é decisão de quem
    // clica, pelo reenvio do Jurídico, nunca por esta rota (guardrails 3.4).
    await situar('UNKNOWN');
    await expectRejection(
      conversations.retryFailedMessage(officeA.session, mensagem.id),
      'not available for retry',
    );
    expect(await situacaoDaEntrega()).toBe('UNKNOWN');

    await situar('FAILED');
    const resultado = await conversations.retryFailedMessage(
      officeA.session,
      mensagem.id,
    );
    expect(resultado).toMatchObject({ requeued: true, status: 'QUEUED' });
    expect(await situacaoDaEntrega()).toBe('PENDING');
    expect(
      (await prisma.message.findUniqueOrThrow({ where: { id: mensagem.id } }))
        .status,
    ).toBe('QUEUED');
  });
});
