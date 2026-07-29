import { resolve } from 'node:path';

import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import { QualificationEngine } from './qualification.engine.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

let organizationId = '';
let contactId = '';
let conversationId = '';
let whatsappInstanceId = '';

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
  await prisma.service.create({
    data: {
      organizationId,
      name: 'Abertura de empresa',
      qualificationFields: ['activity', 'cityState'],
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
    for (const text of [
      'Olá',
      '1',
      'Consultoria de tecnologia',
      'São Paulo/SP',
      '25000',
      '2',
      'sim',
      '30 dias',
      'sim',
    ]) {
      await engine.handleInbound({ ...base, text });
    }

    const prisma = getPrismaClient();
    const [conversation, leads, messages, notifications] = await Promise.all([
      prisma.conversation.findUnique({ where: { id: conversationId } }),
      prisma.lead.findMany({
        where: { organizationId, contactId },
        include: { qualification: true },
      }),
      prisma.message.findMany({
        where: { organizationId, conversationId, direction: 'OUTBOUND' },
      }),
      prisma.notification.findMany({ where: { organizationId } }),
    ]);
    expect(conversation?.automationState).toBe('WAITING_HUMAN');
    expect(leads).toHaveLength(1);
    expect(leads[0]?.status).toBe('QUALIFIED');
    expect(leads[0]?.qualification?.answers).toMatchObject({
      activity: 'Consultoria de tecnologia',
      cityState: 'São Paulo/SP',
      monthlyRevenue: 25000,
      partners: 2,
      hasEmployees: true,
      deadline: '30 dias',
    });
    expect(messages.length).toBe(9);
    expect(notifications).toHaveLength(1);
  });
});
