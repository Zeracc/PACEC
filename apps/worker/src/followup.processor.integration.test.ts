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
  WHATSAPP_PROVIDER: 'mock',
  UAZAPI_TIMEOUT_MS: 10_000,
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
});
