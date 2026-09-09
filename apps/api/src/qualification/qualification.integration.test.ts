import { resolve } from 'node:path';

import {
  disconnectPrisma,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import { AppointmentSchedulingService } from '../appointments/appointment-scheduling.service.js';
import { AppointmentsService } from '../appointments/appointments.service.js';
import { QualificationEngine } from './qualification.engine.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

let organizationId = '';
let contactId = '';
let conversationId = '';
let whatsappInstanceId = '';
let openingServiceId = '';

beforeAll(async () => {
  const prisma = getPrismaClient();
  await prisma.organization.deleteMany();
  const organization = await prisma.organization.create({
    data: { name: 'Qualification test', slug: 'qualification-test' },
  });
  organizationId = organization.id;
  await prisma.user.create({
    data: {
      organizationId,
      name: 'Manager',
      email: 'manager@qualification.test',
      passwordHash: 'not-used',
      role: 'MANAGER',
    },
  });
  const openingService = await prisma.service.create({
    data: {
      organizationId,
      name: 'Abertura de empresa',
      qualificationFields: [
        'activity',
        'cityState',
        'monthlyRevenue',
        'partners',
        'hasEmployees',
        'deadline',
      ],
    },
  });
  openingServiceId = openingService.id;
  await prisma.servicePrice.create({
    data: {
      organizationId,
      serviceId: openingService.id,
      version: 1,
      amountInCents: 99_000,
      billingCycle: 'ONE_TIME',
    },
  });
  await prisma.service.create({
    data: {
      organizationId,
      name: 'Contabilidade mensal',
      description: 'Rotina contábil para empresas em operação.',
      qualificationFields: ['activity'],
    },
  });
  const pipeline = await prisma.pipeline.create({
    data: { organizationId, name: 'Commercial', isDefault: true },
  });
  await prisma.pipelineStage.create({
    data: {
      organizationId,
      pipelineId: pipeline.id,
      name: 'New',
      position: 1,
    },
  });
  await prisma.messageTemplate.create({
    data: {
      organizationId,
      code: 'qualification_follow_up',
      content: 'Podemos continuar?',
      isDefault: true,
    },
  });
  await prisma.followUpSequence.create({
    data: {
      organizationId,
      name: 'Qualification sequence',
      steps: {
        create: [
          {
            position: 1,
            delayMinutes: 60,
            templateCode: 'qualification_follow_up',
          },
        ],
      },
    },
  });
  const instance = await prisma.whatsAppInstance.create({
    data: {
      organizationId,
      provider: 'UAZAPI',
      externalInstanceId: 'qualification-instance',
      displayName: 'Qualification instance',
    },
  });
  whatsappInstanceId = instance.id;
  const contact = await prisma.contact.create({
    data: {
      organizationId,
      name: 'Potential customer',
      phone: '+5511988887777',
    },
  });
  contactId = contact.id;
  const conversation = await prisma.conversation.create({
    data: { organizationId, contactId, whatsappInstanceId },
  });
  conversationId = conversation.id;
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('commercial qualification flow', () => {
  test('reoffers the complete service menu when the initial message was not received', async () => {
    const prisma = getPrismaClient();
    const contact = await prisma.contact.create({
      data: {
        organizationId,
        name: 'Service menu retry customer',
        phone: '+5511988887701',
      },
    });
    const conversation = await prisma.conversation.create({
      data: {
        organizationId,
        contactId: contact.id,
        whatsappInstanceId,
      },
    });
    const engine = new QualificationEngine();
    const base = {
      organizationId,
      contactId: contact.id,
      conversationId: conversation.id,
      whatsappInstanceId,
    };

    await engine.handleInbound({ ...base, text: 'Oi' });
    await engine.handleInbound({ ...base, text: 'Oi' });

    const [awaitingService, replies] = await Promise.all([
      prisma.conversation.findUniqueOrThrow({
        where: { id: conversation.id },
      }),
      prisma.message.findMany({
        where: {
          organizationId,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    expect(awaitingService).toMatchObject({
      automationState: 'AWAITING_SERVICE',
      automationFailureCount: 0,
    });
    expect(replies).toHaveLength(2);
    const retry = replies[1];
    expect(retry?.type).toBe('INTERACTIVE');
    expect(retry?.content).toContain('1. Abertura de empresa');
    expect(retry?.content).toContain('2. Contabilidade mensal');
    expect(retry?.content).not.toContain('atendente');
    const retryPayload = retry?.rawPayload as {
      kind?: string;
      options?: Array<{ id: string; title: string }>;
    };
    expect(retryPayload.kind).toBe('choice');
    expect(retryPayload.options).toHaveLength(2);
    expect(retryPayload.options).toContainEqual({
      id: `service:${openingServiceId}`,
      title: 'Abertura de empresa',
    });

    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        automationState: 'WAITING_HUMAN',
        automationFailureCount: 2,
        automationPausedAt: new Date(),
        automationPauseReason: 'TOO_MANY_INVALID_ANSWERS',
        humanRequestedAt: new Date(),
        humanRequestReason: 'TOO_MANY_INVALID_ANSWERS',
      },
    });
    await engine.handleInbound({ ...base, text: 'Olá, tudo bem?' });

    const recovered = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversation.id },
    });
    expect(recovered).toMatchObject({
      automationState: 'AWAITING_SERVICE',
      automationFailureCount: 0,
      automationPausedAt: null,
      automationPauseReason: null,
      humanRequestedAt: null,
      humanRequestReason: null,
    });
    const recoveredMenu = await prisma.message.findFirstOrThrow({
      where: {
        organizationId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(recoveredMenu.type).toBe('INTERACTIVE');
    expect(recoveredMenu.content).toContain('1. Abertura de empresa');
    expect(recoveredMenu.content).toContain('2. Contabilidade mensal');
  });

  test('collects answers, creates one lead and transfers it to a human', async () => {
    const engine = new QualificationEngine();
    const base = {
      organizationId,
      contactId,
      conversationId,
      whatsappInstanceId,
    };
    await engine.handleInbound({ ...base, text: 'Olá' });
    const welcome = await getPrismaClient().message.findFirst({
      where: { organizationId, conversationId, direction: 'OUTBOUND' },
      include: { outboxMessage: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(welcome).toMatchObject({
      type: 'INTERACTIVE',
      outboxMessage: {
        type: 'WHATSAPP_SEND',
        payload: {
          content: {
            kind: 'choice',
          },
        },
      },
    });
    const rawPayload = welcome?.rawPayload as {
      kind?: string;
      options?: Array<{ id: string; title: string }>;
    };
    expect(rawPayload.kind).toBe('choice');
    expect(rawPayload.options).toContainEqual({
      id: `service:${openingServiceId}`,
      title: 'Abertura de empresa',
    });

    await engine.handleInbound({
      ...base,
      text: 'Abertura de empresa',
      selectionId: `service:${openingServiceId}`,
    });
    const estimate = await getPrismaClient().message.findFirstOrThrow({
      where: { conversationId, direction: 'OUTBOUND' },
      orderBy: { createdAt: 'desc' },
    });
    expect(estimate.content).toContain('R$\u00a0990,00');
    expect(estimate.rawPayload).toMatchObject({
      options: expect.arrayContaining([
        { id: 'service-estimate:yes', title: 'Quero continuar' },
      ]),
    });
    await engine.handleInbound({
      ...base,
      text: 'Quero continuar',
      selectionId: 'service-estimate:yes',
    });
    for (const text of [
      'Consultoria de tecnologia',
      'São Paulo/SP',
      '25000',
      '2',
      'sim',
      '31/12/2099',
      'sim',
    ]) {
      await engine.handleInbound({ ...base, text });
    }

    const prisma = getPrismaClient();
    const [conversation, leads, messages, notifications, followUps] =
      await Promise.all([
        prisma.conversation.findUnique({ where: { id: conversationId } }),
        prisma.lead.findMany({
          where: { organizationId, contactId },
          include: { qualification: true },
        }),
        prisma.message.findMany({
          where: { organizationId, conversationId, direction: 'OUTBOUND' },
        }),
        prisma.notification.findMany({ where: { organizationId } }),
        prisma.followUp.findMany({
          where: { organizationId, conversationId, status: 'PENDING' },
        }),
      ]);
    expect(conversation?.automationState).toBe('WAITING_HUMAN');
    expect(leads).toHaveLength(1);
    expect(leads[0]?.status).toBe('QUALIFIED');
    expect(leads[0]?.serviceId).toBe(openingServiceId);
    expect(leads[0]?.qualification?.answers).toMatchObject({
      activity: 'Consultoria de tecnologia',
      cityState: 'São Paulo/SP',
      monthlyRevenue: 25000,
      partners: 2,
      hasEmployees: true,
      deadline: '2099-12-31',
    });
    expect(messages.length).toBe(10);
    expect(notifications).toHaveLength(1);
    expect(followUps).toHaveLength(1);
    expect(followUps[0]).toMatchObject({
      status: 'PENDING',
      purpose: 'LEAD_NURTURE',
    });
  });

  test('asks for state after a city-only answer and keeps closed answers clickable', async () => {
    const prisma = getPrismaClient();
    const contact = await prisma.contact.create({
      data: {
        organizationId,
        name: 'Guided customer',
        phone: '+5511988887766',
      },
    });
    const conversation = await prisma.conversation.create({
      data: {
        organizationId,
        contactId: contact.id,
        whatsappInstanceId,
      },
    });
    const engine = new QualificationEngine();
    const base = {
      organizationId,
      contactId: contact.id,
      conversationId: conversation.id,
      whatsappInstanceId,
    };

    await engine.handleInbound({ ...base, text: 'Olá' });
    await engine.handleInbound({
      ...base,
      text: 'Abertura de empresa',
      selectionId: `service:${openingServiceId}`,
    });
    await engine.handleInbound({
      ...base,
      text: 'Quero continuar',
      selectionId: 'service-estimate:yes',
    });
    await engine.handleInbound({ ...base, text: 'Consultoria' });
    await engine.handleInbound({ ...base, text: 'Campinas' });

    const awaitingRegion = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversation.id },
    });
    expect(awaitingRegion).toMatchObject({
      automationState: 'AWAITING_STATE_REGION',
      automationFailureCount: 0,
      automationContext: {
        pendingCity: 'Campinas',
      },
    });
    const regionPrompt = await prisma.message.findFirstOrThrow({
      where: { conversationId: conversation.id, direction: 'OUTBOUND' },
      orderBy: { createdAt: 'desc' },
    });
    expect(regionPrompt).toMatchObject({
      type: 'INTERACTIVE',
      rawPayload: {
        options: expect.arrayContaining([
          { id: 'region:sudeste', title: 'Sudeste' },
        ]),
      },
    });

    await engine.handleInbound({
      ...base,
      text: 'Sudeste',
      selectionId: 'region:sudeste',
    });
    expect(
      await prisma.conversation.findUniqueOrThrow({
        where: { id: conversation.id },
      }),
    ).toMatchObject({ automationState: 'AWAITING_STATE' });
    const statePrompt = await prisma.message.findFirstOrThrow({
      where: { conversationId: conversation.id, direction: 'OUTBOUND' },
      orderBy: { createdAt: 'desc' },
    });
    expect(statePrompt).toMatchObject({
      type: 'INTERACTIVE',
      rawPayload: {
        options: expect.arrayContaining([
          { id: 'state:SP', title: 'São Paulo', description: 'SP' },
        ]),
      },
    });

    await engine.handleInbound({
      ...base,
      text: 'São Paulo',
      selectionId: 'state:SP',
    });
    const lead = await prisma.lead.findFirstOrThrow({
      where: { organizationId, contactId: contact.id },
      include: { qualification: true },
    });
    expect(lead.qualification?.answers).toMatchObject({
      cityState: 'Campinas/SP',
    });
    expect(
      await prisma.conversation.findUniqueOrThrow({
        where: { id: conversation.id },
      }),
    ).toMatchObject({ automationState: 'AWAITING_REVENUE' });

    await engine.handleInbound({ ...base, text: '25000' });
    await engine.handleInbound({ ...base, text: '2' });
    const employeePrompt = await prisma.message.findFirstOrThrow({
      where: { conversationId: conversation.id, direction: 'OUTBOUND' },
      orderBy: { createdAt: 'desc' },
    });
    expect(employeePrompt).toMatchObject({
      type: 'INTERACTIVE',
      rawPayload: {
        options: [
          { id: 'boolean:yes', title: 'Sim' },
          { id: 'boolean:no', title: 'Não' },
        ],
      },
    });
    await engine.handleInbound({
      ...base,
      text: 'Não',
      selectionId: 'boolean:no',
    });
    await engine.handleInbound({ ...base, text: '31/12/2099' });
    const confirmation = await prisma.message.findFirstOrThrow({
      where: { conversationId: conversation.id, direction: 'OUTBOUND' },
      orderBy: { createdAt: 'desc' },
    });
    expect(confirmation).toMatchObject({
      type: 'INTERACTIVE',
      rawPayload: {
        options: [
          { id: 'confirm:yes', title: 'Sim, confirmar' },
          { id: 'confirm:correct', title: 'Não, corrigir' },
        ],
      },
    });
  });

  test('records a professional question without inventing technical guidance', async () => {
    const prisma = getPrismaClient();
    const contact = await prisma.contact.create({
      data: {
        organizationId,
        name: 'Question customer',
        phone: '+5511988887755',
      },
    });
    const conversation = await prisma.conversation.create({
      data: { organizationId, contactId: contact.id, whatsappInstanceId },
    });
    const engine = new QualificationEngine();
    const base = {
      organizationId,
      contactId: contact.id,
      conversationId: conversation.id,
      whatsappInstanceId,
    };
    await engine.handleInbound({ ...base, text: 'Olá' });
    await engine.handleInbound({
      ...base,
      text: 'Abertura de empresa',
      selectionId: `service:${openingServiceId}`,
    });
    await engine.handleInbound({
      ...base,
      text: 'Quero continuar',
      selectionId: 'service-estimate:yes',
    });
    await engine.handleInbound({
      ...base,
      text: 'Qual CNAE e regime tributário devo escolher?',
    });

    const [updatedConversation, alert, reply] = await Promise.all([
      prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } }),
      prisma.leadAlert.findFirstOrThrow({
        where: { organizationId, lead: { contactId: contact.id } },
      }),
      prisma.message.findFirstOrThrow({
        where: { conversationId: conversation.id, direction: 'OUTBOUND' },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    expect(updatedConversation.automationState).toBe('AWAITING_ACTIVITY');
    expect(alert).toMatchObject({
      category: 'PROFESSIONAL_REVIEW',
      severity: 'ATTENTION',
    });
    expect(reply.content).toContain('Não vou antecipar uma orientação');
  });

  test('recovers a qualified legacy handoff when the service now requires a meeting', async () => {
    const prisma = getPrismaClient();
    const businessHours = Object.fromEntries(
      [
        'sunday',
        'monday',
        'tuesday',
        'wednesday',
        'thursday',
        'friday',
        'saturday',
      ].map((day) => [day, ['00:00', '23:59']]),
    );
    await prisma.organization.update({
      where: { id: organizationId },
      data: { businessHours },
    });
    await prisma.service.update({
      where: { id: openingServiceId },
      data: { requiresMeeting: true, meetingLeadTimeHours: 0 },
    });
    const pipeline = await prisma.pipeline.findFirstOrThrow({
      where: { organizationId, isDefault: true },
      include: { stages: true },
    });
    const initialStage = pipeline.stages.find((stage) => stage.name === 'New')!;
    const awaitingStage = await prisma.pipelineStage.create({
      data: {
        organizationId,
        pipelineId: pipeline.id,
        name: 'Aguardando agendamento',
        position: 2,
      },
    });
    const contact = await prisma.contact.create({
      data: { organizationId, phone: '+5511988887744' },
    });
    const lead = await prisma.lead.create({
      data: {
        organizationId,
        contactId: contact.id,
        serviceId: openingServiceId,
        pipelineStageId: initialStage.id,
        status: 'QUALIFIED',
        automationActive: false,
        qualification: {
          create: { organizationId, status: 'QUALIFIED', answers: {} },
        },
      },
    });
    const conversation = await prisma.conversation.create({
      data: {
        organizationId,
        contactId: contact.id,
        leadId: lead.id,
        whatsappInstanceId,
        automationState: 'WAITING_HUMAN',
        automationPausedAt: new Date(),
        automationPauseReason: 'LEAD_QUALIFIED',
      },
    });

    await new QualificationEngine().handleInbound({
      organizationId,
      contactId: contact.id,
      conversationId: conversation.id,
      whatsappInstanceId,
      text: 'Quero continuar',
    });

    const [updatedConversation, updatedLead, reply, recovery] =
      await Promise.all([
        prisma.conversation.findUniqueOrThrow({
          where: { id: conversation.id },
        }),
        prisma.lead.findUniqueOrThrow({ where: { id: lead.id } }),
        prisma.message.findFirstOrThrow({
          where: { conversationId: conversation.id, direction: 'OUTBOUND' },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.leadHistory.findFirstOrThrow({
          where: { leadId: lead.id, action: 'MEETING_HANDOFF_RECOVERED' },
        }),
      ]);
    expect(updatedConversation).toMatchObject({
      automationState: 'AWAITING_MEETING_SLOT',
      automationPausedAt: null,
      automationPauseReason: null,
    });
    expect(updatedLead).toMatchObject({
      automationActive: true,
      pipelineStageId: awaitingStage.id,
    });
    expect(reply).toMatchObject({ type: 'INTERACTIVE', status: 'QUEUED' });
    expect(recovery.after).toEqual({
      automationState: 'AWAITING_MEETING_SLOT',
    });
  });

  test('requires and books an available meeting without double booking', async () => {
    const prisma = getPrismaClient();
    const businessHours = Object.fromEntries(
      [
        'sunday',
        'monday',
        'tuesday',
        'wednesday',
        'thursday',
        'friday',
        'saturday',
      ].map((day) => [day, ['00:00', '23:59']]),
    );
    const organization = await prisma.organization.create({
      data: {
        name: 'Meeting test',
        slug: 'meeting-test',
        timezone: 'America/Sao_Paulo',
        businessHours,
      },
    });
    const manager = await prisma.user.create({
      data: {
        organizationId: organization.id,
        name: 'Meeting manager',
        email: 'manager@meeting.test',
        passwordHash: 'not-used',
        role: 'MANAGER',
      },
    });
    const service = await prisma.service.create({
      data: {
        organizationId: organization.id,
        name: 'Abertura com reunião',
        qualificationFields: ['deadline', 'notes'],
        requiresMeeting: true,
        meetingDurationMinutes: 60,
        meetingLeadTimeHours: 0,
      },
    });
    const pipeline = await prisma.pipeline.create({
      data: { organizationId: organization.id, name: 'Meeting pipeline' },
    });
    const stage = await prisma.pipelineStage.create({
      data: {
        organizationId: organization.id,
        pipelineId: pipeline.id,
        name: 'New',
        position: 1,
      },
    });
    await prisma.pipelineStage.createMany({
      data: [
        {
          organizationId: organization.id,
          pipelineId: pipeline.id,
          name: 'Em qualificação',
          position: 2,
        },
        {
          organizationId: organization.id,
          pipelineId: pipeline.id,
          name: 'Aguardando agendamento',
          position: 3,
        },
        {
          organizationId: organization.id,
          pipelineId: pipeline.id,
          name: 'Reunião agendada',
          position: 4,
        },
        {
          organizationId: organization.id,
          pipelineId: pipeline.id,
          name: 'Reunião realizada',
          position: 5,
        },
        {
          organizationId: organization.id,
          pipelineId: pipeline.id,
          name: 'Perdido',
          position: 6,
          isFinal: true,
        },
      ],
    });
    await prisma.pipeline.update({
      where: { id: pipeline.id },
      data: { isDefault: true },
    });
    const instance = await prisma.whatsAppInstance.create({
      data: {
        organizationId: organization.id,
        provider: 'UAZAPI',
        externalInstanceId: 'meeting-instance',
        displayName: 'Meeting instance',
      },
    });
    const contact = await prisma.contact.create({
      data: { organizationId: organization.id, phone: '+5511966665555' },
    });
    const conversation = await prisma.conversation.create({
      data: {
        organizationId: organization.id,
        contactId: contact.id,
        whatsappInstanceId: instance.id,
      },
    });
    const engine = new QualificationEngine();
    const base = {
      organizationId: organization.id,
      contactId: contact.id,
      conversationId: conversation.id,
      whatsappInstanceId: instance.id,
    };

    await engine.handleInbound({ ...base, text: 'Olá' });
    await engine.handleInbound({
      ...base,
      text: service.name,
      selectionId: `service:${service.id}`,
    });
    await engine.handleInbound({
      ...base,
      text: 'Quero continuar',
      selectionId: 'service-estimate:yes',
    });
    for (const text of [
      'Maria da Silva',
      'Campinas/SP',
      'Consultoria de tecnologia',
      '2',
      '25000',
    ]) {
      await engine.handleInbound({ ...base, text });
    }
    await engine.handleInbound({
      ...base,
      text: 'Sim, confirmar',
      selectionId: 'confirm:yes',
    });

    const awaitingSlot = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversation.id },
    });
    const context = awaitingSlot.automationContext as {
      offeredMeetingSlots: string[];
    };
    expect(awaitingSlot.automationState).toBe('AWAITING_MEETING_SLOT');
    expect(context.offeredMeetingSlots.length).toBeGreaterThan(0);

    const selectedSlot = context.offeredMeetingSlots[0]!;
    await engine.handleInbound({
      ...base,
      text: '1',
      selectionId: `appointment:${selectedSlot}`,
    });

    const [scheduledConversation, appointments, lead, notifications] =
      await Promise.all([
        prisma.conversation.findUniqueOrThrow({
          where: { id: conversation.id },
        }),
        prisma.appointment.findMany({
          where: { organizationId: organization.id },
        }),
        prisma.lead.findFirstOrThrow({
          where: { organizationId: organization.id, contactId: contact.id },
        }),
        prisma.notification.findMany({
          where: {
            organizationId: organization.id,
            userId: manager.id,
            type: 'APPOINTMENT_SCHEDULED',
          },
        }),
      ]);
    expect(scheduledConversation.automationState).toBe('MEETING_SCHEDULED');
    expect(appointments).toHaveLength(1);
    expect(appointments[0]).toMatchObject({
      status: 'SCHEDULED',
      timezone: 'America/Sao_Paulo',
      serviceId: service.id,
      externalCalendarEventId: expect.stringContaining('local:'),
      meetingLocation: 'A definir pelo escritório',
    });
    expect(lead).toMatchObject({
      status: 'QUALIFIED',
      automationActive: false,
    });
    expect(notifications).toHaveLength(1);

    await engine.handleInbound({ ...base, text: 'Obrigado' });
    const statusReply = await prisma.message.findFirstOrThrow({
      where: {
        organizationId: organization.id,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(statusReply.content).toContain('Sua reunião está agendada para');
    expect(statusReply.content).toContain('REMARCAR ou CANCELAR');

    await engine.handleInbound({
      ...base,
      text: 'Qual documento preciso levar?',
    });
    const [meetingQuestion, questionReply] = await Promise.all([
      prisma.leadAlert.findFirstOrThrow({
        where: {
          organizationId: organization.id,
          leadId: lead.id,
          category: 'MEETING_QUESTION',
        },
      }),
      prisma.message.findFirstOrThrow({
        where: {
          organizationId: organization.id,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    expect(meetingQuestion.content).toBe('Qual documento preciso levar?');
    expect(questionReply.content).toContain('dúvida foi registrada');

    const secondContact = await prisma.contact.create({
      data: { organizationId: organization.id, phone: '+5511966664444' },
    });
    const secondLead = await prisma.lead.create({
      data: {
        organizationId: organization.id,
        contactId: secondContact.id,
        serviceId: service.id,
        pipelineStageId: stage.id,
      },
    });
    const secondConversation = await prisma.conversation.create({
      data: {
        organizationId: organization.id,
        contactId: secondContact.id,
        leadId: secondLead.id,
        whatsappInstanceId: instance.id,
      },
    });
    const conflicting = await withTransaction((repositories) =>
      new AppointmentSchedulingService().book(repositories, {
        organizationId: organization.id,
        leadId: secondLead.id,
        conversationId: secondConversation.id,
        contactId: secondContact.id,
        service,
        startsAt: new Date(selectedSlot),
        source: 'WHATSAPP',
      }),
    );
    expect(conflicting).toBeNull();

    await engine.handleInbound({ ...base, text: 'remarcar' });
    const rescheduleConversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversation.id },
    });
    const rescheduleContext = rescheduleConversation.automationContext as {
      offeredMeetingSlots: string[];
      reschedulingAppointmentId: string;
    };
    expect(rescheduleConversation.automationState).toBe(
      'AWAITING_MEETING_SLOT',
    );
    expect(rescheduleContext.reschedulingAppointmentId).toBe(
      appointments[0]!.id,
    );
    const whatsappRescheduleSlot = rescheduleContext.offeredMeetingSlots[0]!;
    await engine.handleInbound({
      ...base,
      text: '1',
      selectionId: `appointment:${whatsappRescheduleSlot}`,
    });
    const whatsappRescheduledAppointments = await prisma.appointment.findMany({
      where: { organizationId: organization.id, leadId: lead.id },
    });
    expect(whatsappRescheduledAppointments).toHaveLength(1);
    expect(whatsappRescheduledAppointments[0]!.startsAt.toISOString()).toBe(
      whatsappRescheduleSlot,
    );

    const authenticatedManager = {
      id: manager.id,
      sessionId: 'qualification-test-session',
      organizationId: organization.id,
      name: manager.name,
      email: manager.email,
      role: manager.role,
    };
    const appointmentService = new AppointmentsService();
    const rescheduled = await appointmentService.reschedule(
      authenticatedManager,
      appointments[0]!.id,
      rescheduleContext.offeredMeetingSlots[1],
    );
    expect(rescheduled.startsAt.toISOString()).toBe(
      rescheduleContext.offeredMeetingSlots[1],
    );
    expect(rescheduled.startsAt.getTime()).toBeGreaterThan(Date.now());
    await appointmentService.complete(
      authenticatedManager,
      appointments[0]!.id,
      { status: 'COMPLETED' },
    );
    const completedLead = await prisma.lead.findFirstOrThrow({
      where: { organizationId: organization.id, contactId: contact.id },
      include: { pipelineStage: true },
    });
    expect(completedLead.pipelineStage.name).toBe('Reunião realizada');

    const cancelStartsAt = new Date(context.offeredMeetingSlots.at(-1)!);
    const cancelAppointment = await withTransaction((repositories) =>
      new AppointmentSchedulingService().book(repositories, {
        organizationId: organization.id,
        leadId: secondLead.id,
        conversationId: secondConversation.id,
        contactId: secondContact.id,
        service,
        startsAt: cancelStartsAt,
        source: 'PANEL',
      }),
    );
    expect(cancelAppointment).not.toBeNull();
    await prisma.conversation.update({
      where: { id: secondConversation.id },
      data: {
        automationState: 'MEETING_SCHEDULED',
        automationContext: { appointmentId: cancelAppointment!.id },
      },
    });
    await engine.handleInbound({
      organizationId: organization.id,
      contactId: secondContact.id,
      conversationId: secondConversation.id,
      whatsappInstanceId: instance.id,
      text: 'serviços',
    });
    const [activeMeetingConversation, activeMeetingReply] = await Promise.all([
      prisma.conversation.findUniqueOrThrow({
        where: { id: secondConversation.id },
      }),
      prisma.message.findFirstOrThrow({
        where: {
          organizationId: organization.id,
          conversationId: secondConversation.id,
          direction: 'OUTBOUND',
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    expect(activeMeetingConversation.automationState).toBe('MEETING_SCHEDULED');
    expect(activeMeetingReply.content).toContain('reunião ativa');

    await engine.handleInbound({
      organizationId: organization.id,
      contactId: secondContact.id,
      conversationId: secondConversation.id,
      whatsappInstanceId: instance.id,
      text: 'cancelar',
    });
    expect(
      await prisma.appointment.findUniqueOrThrow({
        where: { id: cancelAppointment!.id },
      }),
    ).toMatchObject({ status: 'CANCELED' });
    expect(
      await prisma.conversation.findUniqueOrThrow({
        where: { id: secondConversation.id },
      }),
    ).toMatchObject({ automationState: 'MEETING_CANCELED' });
    const canceledReply = await prisma.message.findFirstOrThrow({
      where: {
        organizationId: organization.id,
        conversationId: secondConversation.id,
        direction: 'OUTBOUND',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(canceledReply.content).toContain('REMARCAR');
    expect(canceledReply.content).toContain('SERVIÇOS');
    expect(canceledReply.content).toContain('ATENDENTE');

    await engine.handleInbound({
      organizationId: organization.id,
      contactId: secondContact.id,
      conversationId: secondConversation.id,
      whatsappInstanceId: instance.id,
      text: 'SERVIÇOS',
    });
    const [serviceMenuConversation, serviceMenuReply] = await Promise.all([
      prisma.conversation.findUniqueOrThrow({
        where: { id: secondConversation.id },
      }),
      prisma.message.findFirstOrThrow({
        where: {
          organizationId: organization.id,
          conversationId: secondConversation.id,
          direction: 'OUTBOUND',
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    expect(serviceMenuConversation.automationState).toBe('AWAITING_SERVICE');
    expect(serviceMenuConversation.automationContext).not.toMatchObject({
      appointmentId: expect.anything(),
      reschedulingAppointmentId: expect.anything(),
      offeredMeetingSlots: expect.anything(),
    });
    expect(serviceMenuReply.type).toBe('INTERACTIVE');
    expect(serviceMenuReply.content).toContain(service.name);
    await prisma.conversation.update({
      where: { id: secondConversation.id },
      data: { automationState: 'MEETING_CANCELED' },
    });

    const lostAppointment = await withTransaction((repositories) =>
      new AppointmentSchedulingService().book(repositories, {
        organizationId: organization.id,
        leadId: secondLead.id,
        conversationId: secondConversation.id,
        contactId: secondContact.id,
        service,
        startsAt: cancelStartsAt,
        source: 'PANEL',
      }),
    );
    expect(lostAppointment).not.toBeNull();
    await appointmentService.markLost(
      authenticatedManager,
      lostAppointment!.id,
      'Sem interesse após o encontro',
    );
    const [lostLead, canceledLostAppointment] = await Promise.all([
      prisma.lead.findUniqueOrThrow({
        where: { id: secondLead.id },
        include: { pipelineStage: true },
      }),
      prisma.appointment.findUniqueOrThrow({
        where: { id: lostAppointment!.id },
      }),
    ]);
    expect(lostLead).toMatchObject({
      status: 'LOST',
      lostReason: 'Sem interesse após o encontro',
      pipelineStage: { name: 'Perdido' },
    });
    expect(canceledLostAppointment.status).toBe('CANCELED');
  });
});
