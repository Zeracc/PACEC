import { resolve } from 'node:path';

import {
  disconnectPrisma,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import { AppointmentSchedulingService } from '../appointments/appointment-scheduling.service.js';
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
          where: { organizationId, conversationId },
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
    expect(messages.length).toBe(9);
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
    expect(
      await prisma.conversation.findUniqueOrThrow({
        where: { id: conversation.id },
      }),
    ).toMatchObject({ automationState: 'AWAITING_NOTES' });
    const notesPrompt = await prisma.message.findFirstOrThrow({
      where: { conversationId: conversation.id, direction: 'OUTBOUND' },
      orderBy: { createdAt: 'desc' },
    });
    expect(notesPrompt).toMatchObject({
      type: 'INTERACTIVE',
      rawPayload: {
        options: [
          { id: 'notes:add', title: 'Adicionar observação' },
          { id: 'notes:none', title: 'Sem observações' },
        ],
      },
    });
    await engine.handleInbound({
      ...base,
      text: 'Sem observações',
      selectionId: 'notes:none',
    });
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
    });
    expect(lead).toMatchObject({
      status: 'QUALIFIED',
      automationActive: false,
    });
    expect(notifications).toHaveLength(1);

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
  });
});
