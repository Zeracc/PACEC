import { resolve } from 'node:path';

import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import type { WorkerEnvironment } from './config/env.js';
import { OutboxProcessor } from './outbox.processor.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

let organizationId = '';
let leadId = '';
let processId = '';
let conversationId = '';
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
    data: { name: 'OCR processor test', slug: 'ocr-processor-test' },
  });
  organizationId = organization.id;
  const pipeline = await prisma.pipeline.create({
    data: { organizationId, name: 'OCR pipeline', isDefault: true },
  });
  const stage = await prisma.pipelineStage.create({
    data: {
      organizationId,
      pipelineId: pipeline.id,
      name: 'Documentos pendentes',
      position: 1,
    },
  });
  const service = await prisma.service.create({
    data: { organizationId, name: 'Serviço com OCR' },
  });
  const contact = await prisma.contact.create({
    data: { organizationId, phone: '+5511988887777' },
  });
  const lead = await prisma.lead.create({
    data: {
      organizationId,
      contactId: contact.id,
      serviceId: service.id,
      pipelineStageId: stage.id,
      status: 'WON',
    },
  });
  leadId = lead.id;
  const process = await prisma.businessProcess.create({
    data: {
      organizationId,
      leadId: lead.id,
      serviceId: service.id,
      status: 'DOCUMENTS_UNDER_REVIEW',
    },
  });
  processId = process.id;
  const instance = await prisma.whatsAppInstance.create({
    data: {
      organizationId,
      provider: 'UAZAPI',
      externalInstanceId: 'ocr-instance',
      displayName: 'OCR instance',
    },
  });
  whatsappInstanceId = instance.id;
  const conversation = await prisma.conversation.create({
    data: {
      organizationId,
      contactId: contact.id,
      leadId: lead.id,
      whatsappInstanceId: instance.id,
    },
  });
  conversationId = conversation.id;
  const cases = [
    ['Contrato social', 'application/pdf'],
    ['Nota fiscal de serviço', 'image/png'],
    ['Procuração', 'image/webp'],
  ] as const;

  for (const [documentType, mimeType] of cases) {
    const message = await prisma.message.create({
      data: {
        organizationId,
        conversationId: conversation.id,
        whatsappInstanceId: instance.id,
        direction: 'INBOUND',
        type: 'DOCUMENT',
        status: 'DELIVERED',
      },
    });
    const media = await prisma.messageMedia.create({
      data: {
        organizationId,
        messageId: message.id,
        providerMediaId: `media-${message.id}`,
        storageKey: `${organizationId}/${message.id}`,
        status: 'AVAILABLE',
        mimeType,
      },
    });
    const document = await prisma.leadDocument.create({
      data: {
        organizationId,
        leadId: lead.id,
        processId: process.id,
        messageMediaId: media.id,
        documentType,
        ocrStatus: 'PENDING',
      },
    });
    await prisma.outboxMessage.create({
      data: {
        organizationId,
        type: 'OCR_PROCESS',
        payload: { organizationId, documentId: document.id },
      },
    });
  }
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('OCR outbox processor', () => {
  test('completes OCR jobs for corporate, fiscal and generic documents', async () => {
    await new OutboxProcessor(
      mockEnvironment,
      'ocr-processor-integration',
    ).tick();

    const prisma = getPrismaClient();
    const [documents, jobs, history] = await Promise.all([
      prisma.leadDocument.findMany({ where: { organizationId } }),
      prisma.outboxMessage.findMany({
        where: { organizationId, type: 'OCR_PROCESS' },
      }),
      prisma.businessProcessHistory.findMany({
        where: { organizationId, action: 'OCR_EXTRACTED' },
      }),
    ]);
    const byType = Object.fromEntries(
      documents.map((document) => [document.documentType, document]),
    );

    expect(documents).toHaveLength(3);
    expect(jobs.every((job) => job.status === 'SENT')).toBe(true);
    expect(history).toHaveLength(3);
    expect(byType['Contrato social']).toMatchObject({
      ocrStatus: 'COMPLETED',
      ocrProvider: 'local-mock',
      confidence: 0,
      extractedData: {
        documentType: 'DOCUMENTO_SOCIETARIO',
        requiresHumanReview: true,
      },
    });
    expect(byType['Nota fiscal de serviço']).toMatchObject({
      ocrStatus: 'COMPLETED',
      extractedData: {
        documentType: 'DOCUMENTO_FISCAL_FINANCEIRO',
        requiresHumanReview: true,
      },
    });
    expect(byType['Procuração']).toMatchObject({
      ocrStatus: 'COMPLETED',
      extractedData: {
        documentType: 'DOCUMENTO_GENERICO',
        requiresHumanReview: true,
      },
    });
  });

  test('dead-letters a terminal OCR failure and records its diagnostic code', async () => {
    const prisma = getPrismaClient();
    const checklistItem = await prisma.processChecklistItem.create({
      data: {
        organizationId,
        processId,
        code: 'ocr_terminal_failure',
        name: 'Documento com falha',
        ocrEnabled: true,
        status: 'UNDER_REVIEW',
      },
    });
    const message = await prisma.message.create({
      data: {
        organizationId,
        conversationId,
        whatsappInstanceId,
        direction: 'INBOUND',
        type: 'DOCUMENT',
        status: 'DELIVERED',
      },
    });
    const media = await prisma.messageMedia.create({
      data: {
        organizationId,
        messageId: message.id,
        providerMediaId: `terminal-${message.id}`,
        storageKey: `${organizationId}/${message.id}`,
        status: 'AVAILABLE',
        mimeType: 'application/pdf',
        sizeBytes: 182_160,
      },
    });
    const document = await prisma.leadDocument.create({
      data: {
        organizationId,
        leadId,
        processId,
        checklistItemId: checklistItem.id,
        messageMediaId: media.id,
        documentType: checklistItem.name,
        ocrStatus: 'PENDING',
      },
    });
    const job = await prisma.outboxMessage.create({
      data: {
        organizationId,
        type: 'OCR_PROCESS',
        maxAttempts: 1,
        payload: { organizationId, documentId: document.id },
      },
    });

    await new OutboxProcessor(
      { ...mockEnvironment, OCR_PROVIDER: 'disabled' },
      'ocr-terminal-integration',
    ).tick();

    const [failedDocument, deadLetter, history] = await Promise.all([
      prisma.leadDocument.findUniqueOrThrow({ where: { id: document.id } }),
      prisma.outboxMessage.findUniqueOrThrow({ where: { id: job.id } }),
      prisma.businessProcessHistory.findFirstOrThrow({
        where: {
          organizationId,
          processId,
          action: 'OCR_FAILED',
          after: { path: ['documentId'], equals: document.id },
        },
      }),
    ]);
    expect(failedDocument).toMatchObject({
      ocrStatus: 'FAILED',
      ocrProvider: 'disabled',
    });
    expect(deadLetter).toMatchObject({
      status: 'DEAD_LETTER',
      attempts: 1,
      lastError: 'OCR provider is disabled.',
    });
    expect(history.after).toMatchObject({
      documentId: document.id,
      errorCode: 'OCR_PROVIDER_DISABLED',
      attempts: 1,
    });
  });

  test('uses the OCR backoff and preserves a retryable storage failure', async () => {
    const prisma = getPrismaClient();
    const checklistItem = await prisma.processChecklistItem.create({
      data: {
        organizationId,
        processId,
        code: 'ocr_storage_retry',
        name: 'Documento ausente no storage',
        ocrEnabled: true,
        status: 'UNDER_REVIEW',
      },
    });
    const message = await prisma.message.create({
      data: {
        organizationId,
        conversationId,
        whatsappInstanceId,
        direction: 'INBOUND',
        type: 'DOCUMENT',
        status: 'DELIVERED',
      },
    });
    const media = await prisma.messageMedia.create({
      data: {
        organizationId,
        messageId: message.id,
        providerMediaId: `missing-${message.id}`,
        storageKey: `${organizationId}/missing-${message.id}.pdf`,
        status: 'AVAILABLE',
        mimeType: 'application/pdf',
      },
    });
    const document = await prisma.leadDocument.create({
      data: {
        organizationId,
        leadId,
        processId,
        checklistItemId: checklistItem.id,
        messageMediaId: media.id,
        documentType: checklistItem.name,
        ocrStatus: 'PENDING',
      },
    });
    const job = await prisma.outboxMessage.create({
      data: {
        organizationId,
        type: 'OCR_PROCESS',
        payload: { organizationId, documentId: document.id },
      },
    });
    const before = Date.now();

    await new OutboxProcessor(
      {
        ...mockEnvironment,
        OCR_PROVIDER: 'paddleocr',
        PADDLEOCR_API_URL: 'http://ocr:8088',
        PADDLEOCR_API_TOKEN: 'integration-token-with-at-least-24-chars',
      },
      'ocr-storage-retry-integration',
    ).tick();

    const [pendingDocument, failedJob] = await Promise.all([
      prisma.leadDocument.findUniqueOrThrow({ where: { id: document.id } }),
      prisma.outboxMessage.findUniqueOrThrow({ where: { id: job.id } }),
    ]);
    expect(pendingDocument.ocrStatus).toBe('PENDING');
    expect(failedJob).toMatchObject({
      status: 'FAILED',
      attempts: 1,
      lastError: 'OCR document could not be read from private storage.',
    });
    expect(failedJob.availableAt.getTime()).toBeGreaterThanOrEqual(
      before + 55_000,
    );
    expect(failedJob.availableAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 65_000,
    );
  });
});
