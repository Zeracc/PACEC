import { resolve } from 'node:path';

import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import { FollowUpProcessor } from './followup.processor.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

let organizationId = '';
let conversationId = '';
let sequenceId = '';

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
  test('locks a due job, enqueues its message and schedules the next step', async () => {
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
    expect(followUps).toHaveLength(2);
    expect(followUps[0]?.status).toBe('SENT');
    expect(followUps[1]?.status).toBe('PENDING');
    expect(messages).toHaveLength(1);
    expect(outbox).toHaveLength(1);
  });
});
