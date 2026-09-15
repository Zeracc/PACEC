import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import { encryptSecret } from '@pacec/config/secret-crypto';
import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import type { WorkerEnvironment } from './config/env.js';
import { OutboxProcessor } from './outbox.processor.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
if (
  !process.env.TEST_DATABASE_URL ||
  !new URL(process.env.TEST_DATABASE_URL).pathname.includes('test')
)
  throw new Error('Dedicated TEST_DATABASE_URL required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const encryptionKey = Buffer.alloc(32, 7).toString('base64');
const environment = {
  NODE_ENV: 'development',
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  WHATSAPP_PROVIDER: 'per_client',
  ENCRYPTION_KEY: encryptionKey,
  WORKER_POLL_INTERVAL_MS: 1000,
  OCR_PROVIDER: 'mock',
  PADDLEOCR_TIMEOUT_MS: 120000,
  STORAGE_PROVIDER: 'local',
  LOCAL_STORAGE_PATH: '.data/documents',
  UAZAPI_TIMEOUT_MS: 10000,
  SECURITY_ALERTS_ENABLED: false,
} satisfies WorkerEnvironment;
const originalFetch = globalThis.fetch;
let organizationId: string;
let contactId: string;
let conversationId: string;
let messageId: string;
let sends: number;
let approved: boolean;
let category: string;
let payload: {
  organizationId: string;
  messageId: string;
  clientMessageId: string;
  recipientPhone: string;
  provider: string;
  externalInstanceId: string;
  content: { kind: string; text?: string; name?: string; language?: string };
};
const dispatch = () =>
  (
    new OutboxProcessor(environment) as unknown as {
      sendMetaMessage(payload: unknown): Promise<unknown>;
    }
  ).sendMetaMessage(payload);

async function dispatchError() {
  try {
    await dispatch();
  } catch (error) {
    return error;
  }
  throw new Error('Expected dispatch to reject');
}

async function setup(
  options: {
    oldWindow?: boolean;
    optedOut?: boolean;
    automationPaused?: boolean;
  } = {},
) {
  const db = getPrismaClient();
  const suffix = randomUUID();
  const org = await db.organization.create({
    data: { name: 'Meta integration test', slug: `meta-${suffix}` },
  });
  organizationId = org.id;
  const contact = await db.contact.create({
    data: {
      organizationId,
      phone: '+5511999999999',
      optedOutAt: options.optedOut ? new Date() : undefined,
    },
  });
  contactId = contact.id;
  await db.whatsAppConsent.create({
    data: {
      organizationId,
      contactId,
      action: 'GRANTED',
      source: 'TEST',
      categories: ['SERVICE'],
      occurredAt: new Date(Date.now() - 60000),
    },
  });
  const instance = await db.whatsAppInstance.create({
    data: {
      organizationId,
      provider: 'META_CLOUD',
      externalInstanceId: String(Date.now()),
      displayName: 'Meta test',
      accessTokenEncrypted: encryptSecret(
        'synthetic-meta-token',
        encryptionKey,
      ),
      metaWabaId: '98765',
      metaApiVersion: 'v25.0',
    },
  });
  const conversation = await db.conversation.create({
    data: {
      organizationId,
      contactId,
      whatsappInstanceId: instance.id,
      ...(options.automationPaused
        ? {
            automationPausedAt: new Date(),
            automationState: 'WAITING_HUMAN',
          }
        : {}),
    },
  });
  conversationId = conversation.id;
  await db.message.create({
    data: {
      organizationId,
      conversationId,
      whatsappInstanceId: instance.id,
      direction: 'INBOUND',
      providerTimestamp: new Date(
        Date.now() - (options.oldWindow ? 90000000 : 60000),
      ),
    },
  });
  const message = await db.message.create({
    data: {
      organizationId,
      conversationId,
      whatsappInstanceId: instance.id,
      direction: 'OUTBOUND',
      clientMessageId: suffix,
      status: 'QUEUED',
      content: 'Olá',
    },
  });
  messageId = message.id;
  payload = {
    organizationId,
    messageId,
    clientMessageId: suffix,
    recipientPhone: contact.phone,
    provider: 'META_CLOUD',
    externalInstanceId: instance.externalInstanceId,
    content: { kind: 'text', text: 'Olá' },
  };
  sends = 0;
  approved = true;
  category = 'UTILITY';
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (init?.method === 'POST') {
      sends++;
      return Response.json({ messages: [{ id: 'wamid.synthetic' }] });
    }
    return Response.json({
      data: [
        {
          id: 'template-id',
          name: 'follow_up',
          language: 'pt_BR',
          status: approved ? 'APPROVED' : 'PAUSED',
          category,
        },
      ],
    });
  }) as typeof fetch;
}
afterEach(async () => {
  globalThis.fetch = originalFetch;
  if (organizationId)
    await getPrismaClient().organization.delete({
      where: { id: organizationId },
    });
});
afterAll(disconnectPrisma);

describe('Meta tenant delivery policy and durable effects', () => {
  test('sends free text within the real inbound window', async () => {
    await setup();
    expect(await dispatch()).toMatchObject({
      providerMessageId: 'wamid.synthetic',
    });
    expect(sends).toBe(1);
  });
  test('recent ingestion of an old inbound does not reopen the window', async () => {
    await setup({ oldWindow: true });
    expect(await dispatchError()).toMatchObject({
      code: 'META_APPROVED_TEMPLATE_REQUIRED',
    });
    expect(sends).toBe(0);
    expect(
      await getPrismaClient().conversation.findUnique({
        where: { id: conversationId },
      }),
    ).toMatchObject({ automationState: 'WAITING_HUMAN' });
  });
  test('approved template can be sent outside the window and category is recorded', async () => {
    await setup({ oldWindow: true });
    payload.content = {
      kind: 'template',
      name: 'follow_up',
      language: 'pt_BR',
    };
    await dispatch();
    expect(sends).toBe(1);
    expect(
      (await getPrismaClient().message.findUnique({ where: { id: messageId } }))
        ?.rawPayload,
    ).toMatchObject({ templateCategory: 'UTILITY', templateId: 'template-id' });
  });
  test('paused template requires human handling', async () => {
    await setup();
    payload.content = {
      kind: 'template',
      name: 'follow_up',
      language: 'pt_BR',
    };
    approved = false;
    expect(await dispatchError()).toMatchObject({
      code: 'META_TEMPLATE_NOT_APPROVED',
    });
    expect(sends).toBe(0);
  });
  test('marketing without category consent requires human handling', async () => {
    await setup();
    payload.content = {
      kind: 'template',
      name: 'follow_up',
      language: 'pt_BR',
    };
    category = 'MARKETING';
    expect(await dispatchError()).toMatchObject({
      code: 'META_MARKETING_CONSENT_REQUIRED',
    });
    expect(sends).toBe(0);
  });
  test('opt-out blocks an approved template', async () => {
    await setup({ optedOut: true });
    payload.content = {
      kind: 'template',
      name: 'follow_up',
      language: 'pt_BR',
    };
    expect(await dispatchError()).toMatchObject({
      code: 'WHATSAPP_CONTACT_OPTED_OUT',
    });
    expect(sends).toBe(0);
  });
  test('does not send queued automation after human transfer', async () => {
    await setup({ automationPaused: true });
    expect(await dispatchError()).toMatchObject({
      code: 'WHATSAPP_AUTOMATION_PAUSED',
    });
    expect(sends).toBe(0);
  });
  test('rejects mismatched recipient and organization', async () => {
    await setup();
    payload.recipientPhone = '+5511888888888';
    expect(await dispatchError()).toMatchObject({
      code: 'WHATSAPP_POLICY_CONTEXT_INVALID',
    });
    payload.organizationId = randomUUID();
    expect(await dispatchError()).toMatchObject({
      code: 'WHATSAPP_POLICY_CONTEXT_INVALID',
    });
    expect(sends).toBe(0);
  });
  test('retains a send marker after uncertainty and does not resend after restart', async () => {
    await setup();
    globalThis.fetch = (async () => {
      sends++;
      throw new Error('timeout');
    }) as unknown as typeof fetch;
    expect(await dispatchError()).toMatchObject({
      code: 'META_DELIVERY_UNCERTAIN',
    });
    expect(await dispatchError()).toMatchObject({
      code: 'META_DELIVERY_UNCERTAIN',
    });
    expect(sends).toBe(1);
  });
  test('releases the send marker only after a definite retryable rejection', async () => {
    await setup();
    globalThis.fetch = (async () =>
      Response.json(
        { error: { code: 130429 } },
        { status: 429, headers: { 'Retry-After': '10' } },
      )) as unknown as typeof fetch;
    expect(await dispatchError()).toMatchObject({
      retryable: true,
      retryAfterMs: 10000,
    });
    expect(
      (await getPrismaClient().message.findUnique({ where: { id: messageId } }))
        ?.providerSendStartedAt,
    ).toBeNull();
  });
});
