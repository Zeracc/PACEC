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
const ingestion = new WebhookIngestionService(
  metrics,
  new WebhookProcessingService(),
);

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

    expect([first.duplicate, second.duplicate].filter(Boolean)).toHaveLength(1);
    const stored = await getPrismaClient().processedWebhookEvent.findUnique({
      where: {
        provider_externalEventId: {
          provider: 'uazapi',
          externalEventId: event.externalEventId,
        },
      },
    });
    expect(stored).toMatchObject({
      organizationId,
      eventType: 'message.received',
      duplicateCount: 1,
      payload: null,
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
});
