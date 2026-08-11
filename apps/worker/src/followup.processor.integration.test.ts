import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import type { WorkerEnvironment } from './config/env.js';
import { FollowUpProcessor } from './followup.processor.js';
import { OutboxProcessor } from './outbox.processor.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

let organizationId = '';
let conversationId = '';
let sequenceId = '';
let whatsappInstanceId = '';

const mockEnvironment = {
  NODE_ENV: 'development',
  DATABASE_URL: process.env.TEST_DATABASE_URL!,
  WORKER_POLL_INTERVAL_MS: 30_000,
  OCR_PROVIDER: 'mock',
  PADDLEOCR_TIMEOUT_MS: 120_000,
  STORAGE_PROVIDER: 'local',
  LOCAL_STORAGE_PATH: '.data/documents',
  WHATSAPP_PROVIDER: 'mock',
  UAZAPI_TIMEOUT_MS: 10_000,
  SECURITY_ALERTS_ENABLED: false,
} satisfies WorkerEnvironment;

beforeAll(async () => {
  const prisma = getPrismaClient();
  await prisma.organization.deleteMany();
  const organization = await prisma.organization.create({
    data: { name: 'Follow-up test', slug: 'follow-up-test' },
  });
  organizationId = organization.id;
  const contact = await prisma.contact.create({
    data: { organizationId, phone: '+5511977776666' },
  });
  const instance = await prisma.whatsAppInstance.create({
    data: {
      organizationId,
      provider: 'UAZAPI',
      externalInstanceId: 'follow-up-instance',
      displayName: 'Follow-up instance',
    },
  });
  whatsappInstanceId = instance.id;
  const conversation = await prisma.conversation.create({
    data: {
      organizationId,
      contactId: contact.id,
      whatsappInstanceId: instance.id,
      automationState: 'QUALIFIED',
    },
  });
  conversationId = conversation.id;
  for (const [code, content] of [
    ['follow_up_one', 'First follow-up'],
    ['follow_up_two', 'Second follow-up'],
  ]) {
    await prisma.messageTemplate.create({
      data: { organizationId, code, content, isDefault: true },
    });
  }
  const sequence = await prisma.followUpSequence.create({
    data: {
      organizationId,
      name: 'Test sequence',
      steps: {
        create: [
          { position: 1, delayMinutes: 0, templateCode: 'follow_up_one' },
          { position: 2, delayMinutes: 60, templateCode: 'follow_up_two' },
        ],
      },
    },
  });
  sequenceId = sequence.id;
  await prisma.followUp.create({
    data: {
      organizationId,
      conversationId,
      sequenceId,
      stepPosition: 1,
      scheduledAt: new Date(Date.now() - 1_000),
    },
  });
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('follow-up processor', () => {
  test('queues a due job and schedules the next step only after delivery', async () => {
    await new FollowUpProcessor('integration-worker').tick();
    const prisma = getPrismaClient();
    const [followUps, messages, outbox] = await Promise.all([
      prisma.followUp.findMany({
        where: { organizationId, conversationId, sequenceId },
        orderBy: { stepPosition: 'asc' },
      }),
      prisma.message.findMany({ where: { organizationId, conversationId } }),
      prisma.outboxMessage.findMany({
        where: { organizationId, conversationId },
      }),
    ]);
    expect(followUps).toHaveLength(1);
    expect(followUps[0]?.status).toBe('QUEUED');
    expect(messages).toHaveLength(1);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      type: 'WHATSAPP_SEND',
      payload: {
        content: { kind: 'text', text: 'First follow-up' },
      },
    });

    await new OutboxProcessor(mockEnvironment, 'outbox-integration').tick();
    const [sentMessage, sentOutbox, deliveredFollowUps] = await Promise.all([
      prisma.message.findUnique({ where: { id: messages[0]!.id } }),
      prisma.outboxMessage.findUnique({ where: { id: outbox[0]!.id } }),
      prisma.followUp.findMany({
        where: { organizationId, conversationId, sequenceId },
        orderBy: { stepPosition: 'asc' },
      }),
    ]);
    expect(sentMessage).toMatchObject({ status: 'SENT' });
    expect(sentMessage?.providerMessageId).toStartWith('mock-');
    expect(sentOutbox).toMatchObject({ status: 'SENT' });
    expect(deliveredFollowUps).toHaveLength(2);
    expect(deliveredFollowUps[0]?.status).toBe('SENT');
    expect(deliveredFollowUps[1]?.status).toBe('PENDING');
  });

  test('queues appointment reminders at their due time outside business hours', async () => {
    const prisma = getPrismaClient();
    const reminderOrganization = await prisma.organization.create({
      data: {
        name: 'Appointment reminder test',
        slug: 'appointment-reminder-test',
        businessHours: Object.fromEntries(
          [
            'sunday',
            'monday',
            'tuesday',
            'wednesday',
            'thursday',
            'friday',
            'saturday',
          ].map((day) => [day, ['00:00', '00:01']]),
        ),
      },
    });
    const contact = await prisma.contact.create({
      data: {
        organizationId: reminderOrganization.id,
        phone: '+5511955554444',
      },
    });
    const instance = await prisma.whatsAppInstance.create({
      data: {
        organizationId: reminderOrganization.id,
        provider: 'UAZAPI',
        externalInstanceId: 'appointment-reminder-instance',
        displayName: 'Appointment reminder instance',
      },
    });
    const conversation = await prisma.conversation.create({
      data: {
        organizationId: reminderOrganization.id,
        contactId: contact.id,
        whatsappInstanceId: instance.id,
        automationState: 'MEETING_SCHEDULED',
      },
    });
    const reminder = await prisma.followUp.create({
      data: {
        organizationId: reminderOrganization.id,
        conversationId: conversation.id,
        purpose: 'APPOINTMENT_REMINDER',
        content: 'Lembrete de reunião em 1 hora.',
        scheduledAt: new Date(Date.now() - 1_000),
      },
    });

    await new FollowUpProcessor('appointment-reminder-worker').tick();

    expect(
      await prisma.followUp.findUniqueOrThrow({
        where: { id: reminder.id },
      }),
    ).toMatchObject({ status: 'QUEUED' });
  });

  test('continues processing legacy text jobs already present in the queue', async () => {
    const prisma = getPrismaClient();
    const conversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      include: { contact: true },
    });
    const message = await prisma.message.create({
      data: {
        organizationId,
        conversationId,
        whatsappInstanceId,
        clientMessageId: randomUUID(),
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'QUEUED',
        content: 'Legacy queued message',
      },
    });
    await prisma.outboxMessage.create({
      data: {
        organizationId,
        conversationId,
        messageId: message.id,
        type: 'WHATSAPP_SEND_TEXT',
        status: 'PROCESSING',
        lockedAt: new Date(Date.now() - 6 * 60_000),
        lockedBy: 'interrupted-outbox-worker',
        payload: {
          organizationId,
          messageId: message.id,
          clientMessageId: message.clientMessageId,
          recipientPhone: conversation.contact.phone,
          text: 'Legacy queued message',
          provider: 'UAZAPI',
          externalInstanceId: 'follow-up-instance',
        },
      },
    });

    await new OutboxProcessor(mockEnvironment, 'legacy-integration').tick();

    expect(
      await prisma.message.findUnique({ where: { id: message.id } }),
    ).toMatchObject({
      status: 'SENT',
    });
  });

  test('recovers a follow-up left locked by an interrupted worker', async () => {
    const prisma = getPrismaClient();
    const followUp = await prisma.followUp.create({
      data: {
        organizationId,
        conversationId,
        status: 'PROCESSING',
        scheduledAt: new Date(Date.now() - 60_000),
        lockedAt: new Date(Date.now() - 6 * 60_000),
        lockedBy: 'interrupted-worker',
        content: 'Recovered follow-up',
      },
    });

    await new FollowUpProcessor('recovery-worker').tick();

    expect(
      await prisma.followUp.findUnique({ where: { id: followUp.id } }),
    ).toMatchObject({
      status: 'QUEUED',
      attempts: 1,
      lockedAt: null,
      lockedBy: null,
    });
  });

  test('enforces consent and the service window before calling Uazapi', async () => {
    const prisma = getPrismaClient();
    await prisma.outboxMessage.updateMany({
      where: { status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'CANCELED' },
    });
    let providerCalls = 0;
    const server = Bun.serve({
      port: 0,
      fetch: () => {
        providerCalls += 1;
        return Response.json({ messageid: `uazapi-safe-${providerCalls}` });
      },
    });
    const environment = {
      ...mockEnvironment,
      WHATSAPP_PROVIDER: 'uazapi',
      UAZAPI_BASE_URL: server.url.origin,
      UAZAPI_TOKEN: 'uazapi-token-for-safety-tests',
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    } satisfies WorkerEnvironment;

    try {
      const instance = await prisma.whatsAppInstance.create({
        data: {
          organizationId,
          provider: 'UAZAPI',
          externalInstanceId: 'safety-policy-instance',
          displayName: 'Safety policy instance',
        },
      });
      const contact = await prisma.contact.create({
        data: { organizationId, phone: '+5511966665555' },
      });
      const conversation = await prisma.conversation.create({
        data: {
          organizationId,
          contactId: contact.id,
          whatsappInstanceId: instance.id,
        },
      });
      await prisma.message.create({
        data: {
          organizationId,
          conversationId: conversation.id,
          whatsappInstanceId: instance.id,
          providerMessageId: 'inbound-safety-policy',
          direction: 'INBOUND',
          status: 'DELIVERED',
          content: 'Olá',
        },
      });
      const blocked = await createOutboundTestMessage({
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId: instance.id,
        externalInstanceId: instance.externalInstanceId,
        recipientPhone: contact.phone,
        content: 'Mensagem sem opt-in',
      });

      await new OutboxProcessor(environment, 'safety-block-worker').tick();

      expect(providerCalls).toBe(0);
      expect(
        await prisma.message.findUnique({ where: { id: blocked.messageId } }),
      ).toMatchObject({
        status: 'FAILED',
        failureCode: 'WHATSAPP_CONSENT_REQUIRED',
      });

      await prisma.whatsAppConsent.create({
        data: {
          organizationId,
          contactId: contact.id,
          action: 'GRANTED',
          source: 'TEST_USER_INITIATED',
          categories: ['SERVICE'],
          evidence: 'integration-test',
          occurredAt: new Date(),
        },
      });
      await prisma.message.updateMany({
        where: { conversationId: conversation.id, direction: 'INBOUND' },
        data: { createdAt: new Date(Date.now() - 25 * 60 * 60_000) },
      });
      const expired = await createOutboundTestMessage({
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId: instance.id,
        externalInstanceId: instance.externalInstanceId,
        recipientPhone: contact.phone,
        content: 'Mensagem fora da janela',
      });

      await new OutboxProcessor(environment, 'safety-window-worker').tick();

      expect(providerCalls).toBe(0);
      expect(
        await prisma.message.findUnique({ where: { id: expired.messageId } }),
      ).toMatchObject({
        status: 'FAILED',
        failureCode: 'WHATSAPP_SERVICE_WINDOW_EXPIRED',
      });
      await prisma.message.create({
        data: {
          organizationId,
          conversationId: conversation.id,
          whatsappInstanceId: instance.id,
          providerMessageId: 'inbound-safety-policy-renewed',
          direction: 'INBOUND',
          status: 'DELIVERED',
          content: 'Continuar',
        },
      });
      const allowed = await createOutboundTestMessage({
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId: instance.id,
        externalInstanceId: instance.externalInstanceId,
        recipientPhone: contact.phone,
        content: 'Mensagem consentida',
      });

      await new OutboxProcessor(environment, 'safety-allow-worker').tick();

      expect(providerCalls).toBe(1);
      expect(
        await prisma.message.findUnique({ where: { id: allowed.messageId } }),
      ).toMatchObject({
        status: 'SENT',
        providerMessageId: 'uazapi-safe-1',
      });

      await prisma.whatsAppInstance.update({
        where: { id: instance.id },
        data: {
          qualityCircuitState: 'OPEN',
          qualityCircuitOpenedAt: new Date(),
          qualityCircuitReason: 'INTEGRATION_TEST',
        },
      });
      const circuitBlocked = await createOutboundTestMessage({
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId: instance.id,
        externalInstanceId: instance.externalInstanceId,
        recipientPhone: contact.phone,
        content: 'Mensagem com circuito aberto',
      });

      await new OutboxProcessor(environment, 'safety-circuit-worker').tick();

      expect(providerCalls).toBe(1);
      expect(
        await prisma.message.findUnique({
          where: { id: circuitBlocked.messageId },
        }),
      ).toMatchObject({
        status: 'FAILED',
        failureCode: 'WHATSAPP_CIRCUIT_OPEN',
      });
    } finally {
      server.stop(true);
    }
  });
});

async function createOutboundTestMessage(input: {
  organizationId: string;
  conversationId: string;
  whatsappInstanceId: string;
  externalInstanceId: string;
  recipientPhone: string;
  content: string;
}) {
  const prisma = getPrismaClient();
  const clientMessageId = randomUUID();
  const message = await prisma.message.create({
    data: {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      whatsappInstanceId: input.whatsappInstanceId,
      clientMessageId,
      direction: 'OUTBOUND',
      type: 'TEXT',
      status: 'QUEUED',
      content: input.content,
    },
  });
  await prisma.outboxMessage.create({
    data: {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      messageId: message.id,
      type: 'WHATSAPP_SEND',
      payload: {
        organizationId: input.organizationId,
        messageId: message.id,
        clientMessageId,
        recipientPhone: input.recipientPhone,
        content: { kind: 'text', text: input.content },
        provider: 'UAZAPI',
        externalInstanceId: input.externalInstanceId,
      },
    },
  });
  return { messageId: message.id };
}
