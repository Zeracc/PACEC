import { resolve } from 'node:path';

import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import type { AuthenticatedUser } from '../auth/types.js';
import { ConversationsService } from './conversations.service.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const conversations = new ConversationsService();
let organizationId = '';
let user: AuthenticatedUser;
let pipelineStageId = '';
let whatsappInstanceId = '';

beforeAll(async () => {
  const prisma = getPrismaClient();
  const suffix = crypto.randomUUID();
  const organization = await prisma.organization.create({
    data: {
      name: 'Conversation test',
      slug: `conversation-test-${suffix}`,
    },
  });
  organizationId = organization.id;
  const persistedUser = await prisma.user.create({
    data: {
      organizationId,
      name: 'Agent',
      email: `agent-${suffix}@conversation.test`,
      passwordHash: 'not-used',
      role: 'AGENT',
    },
  });
  user = {
    id: persistedUser.id,
    organizationId,
    role: 'AGENT',
    sessionId: crypto.randomUUID(),
    email: persistedUser.email,
    name: persistedUser.name,
  };
  const pipeline = await prisma.pipeline.create({
    data: {
      organizationId,
      name: 'Commercial',
      isDefault: true,
    },
  });
  const stage = await prisma.pipelineStage.create({
    data: {
      organizationId,
      pipelineId: pipeline.id,
      name: 'New',
      position: 1,
    },
  });
  pipelineStageId = stage.id;
  const instance = await prisma.whatsAppInstance.create({
    data: {
      organizationId,
      provider: 'UAZAPI',
      externalInstanceId: `conversation-instance-${suffix}`,
      displayName: 'Conversation instance',
    },
  });
  whatsappInstanceId = instance.id;
});

afterAll(async () => {
  if (organizationId) {
    await getPrismaClient().organization.delete({
      where: { id: organizationId },
    });
  }
  await disconnectPrisma();
});

async function createConversation(phone: string) {
  const prisma = getPrismaClient();
  const contact = await prisma.contact.create({
    data: {
      organizationId,
      name: 'Potential customer',
      phone,
    },
  });
  const conversation = await prisma.conversation.create({
    data: {
      organizationId,
      contactId: contact.id,
      whatsappInstanceId,
    },
  });
  return { contact, conversation };
}

describe('conversation panel commands', () => {
  test('paginates conversations and returns the matching total', async () => {
    const prisma = getPrismaClient();
    const phones = ['+551197770001', '+551197770002', '+551197770003'];
    for (const [index, phone] of phones.entries()) {
      const { conversation } = await createConversation(phone);
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: new Date(Date.now() + index * 1_000) },
      });
    }

    const result = await conversations.list(user, {
      search: '9777000',
      page: '2',
      pageSize: '2',
    });

    expect(result.items).toHaveLength(1);
    expect(result.pagination).toEqual({
      page: 2,
      pageSize: 2,
      total: 3,
      totalPages: 2,
    });
  });

  test('paginates messages inside the selected chat', async () => {
    const prisma = getPrismaClient();
    const { conversation } = await createConversation('+551197770010');
    const baseTime = Date.now() - 10_000;
    for (let index = 1; index <= 5; index += 1) {
      await prisma.message.create({
        data: {
          organizationId,
          conversationId: conversation.id,
          whatsappInstanceId,
          providerMessageId: `chat-page-${crypto.randomUUID()}`,
          direction: 'INBOUND',
          type: 'TEXT',
          status: 'DELIVERED',
          content: `Mensagem ${index}`,
          createdAt: new Date(baseTime + index * 1_000),
        },
      });
    }

    const result = await conversations.details(user, conversation.id, {
      messagePage: '2',
      messagePageSize: '2',
    });

    expect(result.messages.map((message) => message.content)).toEqual([
      'Mensagem 2',
      'Mensagem 3',
    ]);
    expect(result.messagePagination).toEqual({
      page: 2,
      pageSize: 2,
      total: 5,
      totalPages: 3,
    });
  });

  test('requeues a failed outbound message by its visible message id', async () => {
    const prisma = getPrismaClient();
    const { conversation } = await createConversation('+5511988887701');
    const message = await prisma.message.create({
      data: {
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId,
        createdByUserId: user.id,
        clientMessageId: crypto.randomUUID(),
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'FAILED',
        content: 'Mensagem manual',
        failedAt: new Date(),
        failureCode: 'UAZAPI_UPSTREAM_ERROR',
      },
    });
    const outbox = await prisma.outboxMessage.create({
      data: {
        organizationId,
        conversationId: conversation.id,
        messageId: message.id,
        type: 'WHATSAPP_SEND',
        payload: { messageId: message.id },
        status: 'DEAD_LETTER',
        attempts: 5,
        maxAttempts: 5,
        lastError: 'Network delivery failed.',
      },
    });

    const result = await conversations.retryFailedMessage(user, message.id);
    expect(result).toEqual({ requeued: true, status: 'QUEUED' });

    const updatedMessage = await prisma.message.findUniqueOrThrow({
      where: { id: message.id },
    });
    const updatedOutbox = await prisma.outboxMessage.findUniqueOrThrow({
      where: { id: outbox.id },
    });
    expect(updatedMessage).toMatchObject({
      status: 'QUEUED',
      failedAt: null,
      failureCode: null,
    });
    expect(updatedOutbox).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      lastError: null,
    });
  });

  test('deletes only an inbound message and recalculates the conversation date', async () => {
    const prisma = getPrismaClient();
    const { conversation } = await createConversation('+5511988887704');
    const previousMessageAt = new Date(Date.now() - 60_000);
    const receivedMessageAt = new Date();
    await prisma.message.create({
      data: {
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId,
        clientMessageId: crypto.randomUUID(),
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'SENT',
        content: 'Mensagem anterior',
        createdAt: previousMessageAt,
      },
    });
    const receivedMessage = await prisma.message.create({
      data: {
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId,
        providerMessageId: `received-${crypto.randomUUID()}`,
        direction: 'INBOUND',
        type: 'TEXT',
        status: 'DELIVERED',
        content: 'Mensagem recebida que sera excluida',
        createdAt: receivedMessageAt,
      },
    });
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: receivedMessageAt },
    });

    const result = await conversations.deleteInboundMessage(
      user,
      receivedMessage.id,
    );
    expect(result).toEqual({ deleted: true });

    const deletedMessage = await prisma.message.findUnique({
      where: { id: receivedMessage.id },
    });
    const updatedConversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversation.id },
    });
    const auditLog = await prisma.auditLog.findFirst({
      where: {
        organizationId,
        entityId: receivedMessage.id,
        action: 'INBOUND_MESSAGE_DELETED',
      },
    });
    expect(deletedMessage).toBeNull();
    expect(updatedConversation.lastMessageAt?.getTime()).toBe(
      previousMessageAt.getTime(),
    );
    expect(auditLog?.userId).toBe(user.id);
  });

  test('does not delete an outbound message', async () => {
    const prisma = getPrismaClient();
    const { conversation } = await createConversation('+5511988887705');
    const outbound = await prisma.message.create({
      data: {
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId,
        clientMessageId: crypto.randomUUID(),
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'SENT',
        content: 'Mensagem enviada',
      },
    });

    let failure: unknown;
    try {
      await conversations.deleteInboundMessage(user, outbound.id);
    } catch (caught) {
      failure = caught;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('Received message not found.');
    expect(
      await prisma.message.findUnique({ where: { id: outbound.id } }),
    ).not.toBeNull();
  });

  test('creates and loses a lead before qualification has started', async () => {
    const prisma = getPrismaClient();
    const { contact, conversation } =
      await createConversation('+5511988887702');

    const result = await conversations.disqualify(
      user,
      conversation.id,
      'Fora do perfil atendido',
    );

    expect(result).toMatchObject({ updated: true, created: true });
    const updatedConversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversation.id },
    });
    const lead = await prisma.lead.findUniqueOrThrow({
      where: { id: result.leadId },
    });
    expect(updatedConversation).toMatchObject({
      leadId: result.leadId,
      status: 'CLOSED',
      automationState: 'CLOSED',
    });
    expect(lead).toMatchObject({
      contactId: contact.id,
      pipelineStageId,
      serviceId: null,
      status: 'LOST',
      automationActive: false,
      lostReason: 'Fora do perfil atendido',
      nextActionAt: null,
    });
    expect(lead.lostAt).toBeInstanceOf(Date);
  });

  test('loses an attached lead that is still new', async () => {
    const prisma = getPrismaClient();
    const { contact, conversation } =
      await createConversation('+5511988887703');
    const lead = await prisma.lead.create({
      data: {
        organizationId,
        contactId: contact.id,
        pipelineStageId,
        source: 'WHATSAPP',
        status: 'NEW',
      },
    });
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { leadId: lead.id, automationState: 'AWAITING_ACTIVITY' },
    });

    const result = await conversations.disqualify(
      user,
      conversation.id,
      'Cliente desistiu',
    );

    expect(result).toEqual({
      updated: true,
      created: false,
      leadId: lead.id,
    });
    const updatedLead = await prisma.lead.findUniqueOrThrow({
      where: { id: lead.id },
    });
    expect(updatedLead).toMatchObject({
      status: 'LOST',
      lostReason: 'Cliente desistiu',
    });
  });
});
