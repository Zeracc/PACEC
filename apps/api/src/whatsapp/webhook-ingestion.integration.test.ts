import { resolve } from 'node:path';

import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import { WebhookIngestionService } from './webhook-ingestion.service.js';
import { WebhookMetricsService } from './webhook-metrics.service.js';
import { WebhookProcessingService } from './webhook-processing.service.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

let organizationId = '';
let externalInstanceId = '';
const metrics = new WebhookMetricsService();
const processing = new WebhookProcessingService();
const ingestion = new WebhookIngestionService(metrics, processing);

beforeAll(async () => {
  const prisma = getPrismaClient();
  await prisma.organization.deleteMany();
  const organization = await prisma.organization.create({
    data: { name: 'Organização webhook', slug: 'webhook-test-organization' },
  });
  organizationId = organization.id;
  externalInstanceId = 'uazapi-webhook-instance-1';
  await prisma.whatsAppInstance.create({
    data: {
      organizationId,
      provider: 'UAZAPI',
      externalInstanceId,
      displayName: 'Instância de testes',
    },
  });
  await prisma.service.create({
    data: {
      organizationId,
      name: 'Abertura de empresa',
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
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('webhook ingestion and idempotency', () => {
  test('records an event only once under concurrent delivery and counts duplicates', async () => {
    const event = {
      provider: 'uazapi',
      externalEventId: `${externalInstanceId}:messages:message-1`,
      providerInstanceId: externalInstanceId,
      type: 'message.received' as const,
      occurredAt: new Date(),
      providerMessageId: 'message-1',
      senderPhone: '5511999999999',
      text: 'Olá',
      rawPayload: { event: 'messages', message: { messageid: 'message-1' } },
    };

    const [first, second] = await Promise.all([
      ingestion.accept(externalInstanceId, event),
      ingestion.accept(externalInstanceId, event),
    ]);
    await processing.tick();

    expect([first.duplicate, second.duplicate].filter(Boolean)).toHaveLength(1);
    const [stored, contact] = await Promise.all([
      getPrismaClient().processedWebhookEvent.findUnique({
        where: {
          provider_externalEventId: {
            provider: 'uazapi',
            externalEventId: event.externalEventId,
          },
        },
      }),
      getPrismaClient().contact.findFirst({
        where: { organizationId, phone: '+5511999999999' },
        include: {
          whatsappConsents: { orderBy: { occurredAt: 'desc' }, take: 1 },
        },
      }),
    ]);
    expect(stored).toMatchObject({
      organizationId,
      eventType: 'message.received',
      duplicateCount: 1,
      payload: null,
    });
    expect(contact?.whatsappConsents[0]).toMatchObject({
      action: 'GRANTED',
      source: 'WHATSAPP_USER_INITIATED',
      categories: ['SERVICE'],
      evidence: 'provider-message:message-1',
    });
    expect(metrics.snapshot()).toMatchObject({ uazapi: 1 });
  });

  test('stores the original payload only for an unknown event', async () => {
    const result = await ingestion.accept(externalInstanceId, {
      provider: 'uazapi',
      externalEventId: `${externalInstanceId}:presence:unknown-1`,
      providerInstanceId: externalInstanceId,
      type: 'unknown',
      occurredAt: new Date(),
      rawPayload: { event: 'presence', state: 'composing' },
    });
    await processing.tick();
    expect(result).toMatchObject({ accepted: true, duplicate: false });

    const stored = await getPrismaClient().processedWebhookEvent.findUnique({
      where: {
        provider_externalEventId: {
          provider: 'uazapi',
          externalEventId: `${externalInstanceId}:presence:unknown-1`,
        },
      },
    });
    expect(stored?.payload).toEqual({ event: 'presence', state: 'composing' });
  });

  test('recovers a webhook left locked by an interrupted process', async () => {
    const prisma = getPrismaClient();
    const senderPhone = '5511988881111';
    const externalEventId = `${externalInstanceId}:messages:recovered-1`;
    const occurredAt = new Date();
    await prisma.processedWebhookEvent.create({
      data: {
        organizationId,
        provider: 'uazapi',
        externalEventId,
        eventType: 'message.received',
        streamKey: `uazapi:${externalInstanceId}:${senderPhone}`,
        status: 'PROCESSING',
        attempts: 1,
        availableAt: new Date(Date.now() - 10_000),
        lockedAt: new Date(Date.now() - 6 * 60_000),
        lockedBy: 'interrupted-process',
        normalizedEvent: {
          provider: 'uazapi',
          externalEventId,
          providerInstanceId: externalInstanceId,
          type: 'message.received',
          occurredAt: occurredAt.toISOString(),
          senderPhone,
          providerMessageId: 'recovered-1',
          text: 'Olá',
        },
      },
    });

    await processing.tick();

    const [stored, inbound] = await Promise.all([
      prisma.processedWebhookEvent.findUnique({
        where: {
          provider_externalEventId: {
            provider: 'uazapi',
            externalEventId,
          },
        },
      }),
      prisma.message.findFirst({
        where: {
          organizationId,
          providerMessageId: 'recovered-1',
          direction: 'INBOUND',
        },
      }),
    ]);
    expect(stored).toMatchObject({
      status: 'PROCESSED',
      attempts: 2,
      lockedAt: null,
      lockedBy: null,
    });
    expect(inbound).not.toBeNull();
  });

  test('processes consecutive messages from one contact in arrival order', async () => {
    const prisma = getPrismaClient();
    const senderPhone = '5511977772222';
    const streamKey = `uazapi:${externalInstanceId}:${senderPhone}`;
    const firstAt = new Date(Date.now() - 2_000);
    const secondAt = new Date(Date.now() - 1_000);
    const thirdAt = new Date();
    for (const event of [
      {
        externalEventId: `${externalInstanceId}:messages:ordered-1`,
        providerMessageId: 'ordered-1',
        occurredAt: firstAt,
        text: 'Olá',
      },
      {
        externalEventId: `${externalInstanceId}:messages:ordered-2`,
        providerMessageId: 'ordered-2',
        occurredAt: secondAt,
        text: '1',
      },
      {
        externalEventId: `${externalInstanceId}:messages:ordered-3`,
        providerMessageId: 'ordered-3',
        occurredAt: thirdAt,
        text: 'Sim',
      },
    ]) {
      await prisma.processedWebhookEvent.create({
        data: {
          organizationId,
          provider: 'uazapi',
          externalEventId: event.externalEventId,
          eventType: 'message.received',
          streamKey,
          processedAt: event.occurredAt,
          normalizedEvent: {
            provider: 'uazapi',
            externalEventId: event.externalEventId,
            providerInstanceId: externalInstanceId,
            type: 'message.received',
            occurredAt: event.occurredAt.toISOString(),
            senderPhone,
            providerMessageId: event.providerMessageId,
            text: event.text,
          },
        },
      });
    }

    await processing.tick();

    const contact = await prisma.contact.findUniqueOrThrow({
      where: {
        organizationId_phone: {
          organizationId,
          phone: `+${senderPhone}`,
        },
      },
    });
    const conversation = await prisma.conversation.findFirstOrThrow({
      where: { organizationId, contactId: contact.id },
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        lead: true,
      },
    });
    expect(conversation.automationState).toBe('AWAITING_ACTIVITY');
    expect(conversation.lead?.serviceId).not.toBeNull();
    expect(
      conversation.messages
        .filter((message) => message.direction === 'INBOUND')
        .map((message) => message.providerMessageId),
    ).toEqual(['ordered-1', 'ordered-2', 'ordered-3']);
    expect(
      conversation.messages
        .filter((message) => message.direction === 'OUTBOUND')
        .map((message) => message.type),
    ).toEqual(['INTERACTIVE', 'INTERACTIVE', 'TEXT']);
  });
});
