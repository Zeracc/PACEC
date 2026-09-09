import { resolve } from 'node:path';

import { ConflictException } from '@nestjs/common';
import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import type { AuthenticatedUser } from '../auth/types.js';
import { ProcessesService } from './processes.service.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

let user: AuthenticatedUser;
let documentId = '';
let jobId = '';
let processId = '';
let reviewDocumentId = '';
let reviewChecklistItemId = '';

beforeAll(async () => {
  const prisma = getPrismaClient();
  await prisma.organization.deleteMany();
  const organization = await prisma.organization.create({
    data: { name: 'OCR retry test', slug: 'ocr-retry-test' },
  });
  const storedUser = await prisma.user.create({
    data: {
      organizationId: organization.id,
      name: 'OCR reviewer',
      email: 'ocr-reviewer@pacec.test',
      passwordHash: 'not-used',
      role: 'MANAGER',
    },
  });
  user = {
    id: storedUser.id,
    organizationId: organization.id,
    sessionId: 'ocr-retry-session',
    name: storedUser.name,
    email: storedUser.email,
    role: storedUser.role,
  };
  const pipeline = await prisma.pipeline.create({
    data: { organizationId: organization.id, name: 'OCR pipeline' },
  });
  const stage = await prisma.pipelineStage.create({
    data: {
      organizationId: organization.id,
      pipelineId: pipeline.id,
      name: 'Documentos pendentes',
      position: 1,
    },
  });
  const service = await prisma.service.create({
    data: { organizationId: organization.id, name: 'Serviço OCR' },
  });
  const contact = await prisma.contact.create({
    data: { organizationId: organization.id, phone: '+5511977770000' },
  });
  const lead = await prisma.lead.create({
    data: {
      organizationId: organization.id,
      contactId: contact.id,
      serviceId: service.id,
      pipelineStageId: stage.id,
      status: 'WON',
    },
  });
  const proposal = await prisma.proposal.create({
    data: {
      organizationId: organization.id,
      leadId: lead.id,
      serviceId: service.id,
      status: 'PAID',
      amountInCents: 10_000,
      firstChargeAmountInCents: 10_000,
      billingCycle: 'ONE_TIME',
    },
  });
  const sale = await prisma.sale.create({
    data: {
      organizationId: organization.id,
      proposalId: proposal.id,
      leadId: lead.id,
      serviceId: service.id,
      paymentStatus: 'PAID',
      firstChargeAmountInCents: 10_000,
      recurringAmountInCents: 0,
      billingCycle: 'ONE_TIME',
      paidAt: new Date(),
    },
  });
  const process = await prisma.businessProcess.create({
    data: {
      organizationId: organization.id,
      leadId: lead.id,
      saleId: sale.id,
      serviceId: service.id,
      status: 'DOCUMENTS_UNDER_REVIEW',
    },
  });
  processId = process.id;
  const checklistItem = await prisma.processChecklistItem.create({
    data: {
      organizationId: organization.id,
      processId: process.id,
      code: 'contrato_social',
      name: 'Contrato social',
      ocrEnabled: true,
      status: 'UNDER_REVIEW',
    },
  });
  const instance = await prisma.whatsAppInstance.create({
    data: {
      organizationId: organization.id,
      provider: 'UAZAPI',
      externalInstanceId: 'ocr-retry-instance',
      displayName: 'OCR retry instance',
    },
  });
  const conversation = await prisma.conversation.create({
    data: {
      organizationId: organization.id,
      contactId: contact.id,
      leadId: lead.id,
      whatsappInstanceId: instance.id,
    },
  });
  const message = await prisma.message.create({
    data: {
      organizationId: organization.id,
      conversationId: conversation.id,
      whatsappInstanceId: instance.id,
      direction: 'INBOUND',
      type: 'DOCUMENT',
      status: 'DELIVERED',
    },
  });
  const media = await prisma.messageMedia.create({
    data: {
      organizationId: organization.id,
      messageId: message.id,
      providerMediaId: 'ocr-retry-media',
      storageKey: `${organization.id}/private-document.pdf`,
      status: 'AVAILABLE',
      mimeType: 'application/pdf',
    },
  });
  const document = await prisma.leadDocument.create({
    data: {
      organizationId: organization.id,
      leadId: lead.id,
      processId: process.id,
      checklistItemId: checklistItem.id,
      messageMediaId: media.id,
      documentType: checklistItem.name,
      ocrStatus: 'FAILED',
      ocrProvider: 'paddleocr',
    },
  });
  documentId = document.id;
  const job = await prisma.outboxMessage.create({
    data: {
      organizationId: organization.id,
      type: 'OCR_PROCESS',
      status: 'DEAD_LETTER',
      attempts: 5,
      maxAttempts: 5,
      lastError: 'PaddleOCR exceeded the processing timeout.',
      payload: { organizationId: organization.id, documentId: document.id },
    },
  });
  jobId = job.id;
  const reviewChecklist = await prisma.processChecklistItem.create({
    data: {
      organizationId: organization.id,
      processId: process.id,
      code: 'documento_pessoal',
      name: 'Documento pessoal',
      ocrEnabled: true,
      status: 'UNDER_REVIEW',
    },
  });
  reviewChecklistItemId = reviewChecklist.id;
  const reviewMessage = await prisma.message.create({
    data: {
      organizationId: organization.id,
      conversationId: conversation.id,
      whatsappInstanceId: instance.id,
      direction: 'INBOUND',
      type: 'IMAGE',
      status: 'DELIVERED',
    },
  });
  const reviewMedia = await prisma.messageMedia.create({
    data: {
      organizationId: organization.id,
      messageId: reviewMessage.id,
      providerMediaId: 'ocr-review-media',
      storageKey: `${organization.id}/identity.jpg`,
      status: 'AVAILABLE',
      mimeType: 'image/jpeg',
    },
  });
  const reviewDocument = await prisma.leadDocument.create({
    data: {
      organizationId: organization.id,
      leadId: lead.id,
      processId: process.id,
      checklistItemId: reviewChecklist.id,
      messageMediaId: reviewMedia.id,
      documentType: reviewChecklist.name,
      status: 'RECEIVED',
      ocrStatus: 'COMPLETED',
      ocrProvider: 'paddleocr',
      extractedText: 'CPF 529.982.247-25',
      extractedData: {
        cpfCandidates: ['529.982.247-25'],
        requiresHumanReview: true,
      },
      confidence: 0.87,
    },
  });
  reviewDocumentId = reviewDocument.id;
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('OCR retry', () => {
  test('persists corrected visual fields and updates the checklist atomically', async () => {
    await expect(
      new ProcessesService().reviewOcr(user, reviewDocumentId, {
        status: 'VALIDATED',
        correctedData: {
          cpfCandidates: ['52998224725'],
          requiresHumanReview: true,
        },
      }),
    ).resolves.toEqual({ updated: true });

    const prisma = getPrismaClient();
    const [document, checklist, history] = await Promise.all([
      prisma.leadDocument.findUniqueOrThrow({
        where: { id: reviewDocumentId },
      }),
      prisma.processChecklistItem.findUniqueOrThrow({
        where: { id: reviewChecklistItemId },
      }),
      prisma.businessProcessHistory.findFirstOrThrow({
        where: { processId, action: 'DOCUMENT_APPROVED' },
      }),
    ]);
    expect(document).toMatchObject({
      status: 'VALIDATED',
      extractedData: { cpfCandidates: ['52998224725'] },
      reviewedByUserId: user.id,
    });
    expect(checklist).toMatchObject({
      status: 'APPROVED',
      responsibleId: user.id,
    });
    expect(history.after).toMatchObject({ documentId: reviewDocumentId });
  });

  test('atomically resets the document and requeues its dead letter job', async () => {
    await expect(
      new ProcessesService().retryOcr(user, documentId),
    ).resolves.toEqual({ requeued: true });

    const prisma = getPrismaClient();
    const [document, job, history, audit] = await Promise.all([
      prisma.leadDocument.findUniqueOrThrow({ where: { id: documentId } }),
      prisma.outboxMessage.findUniqueOrThrow({ where: { id: jobId } }),
      prisma.businessProcessHistory.findFirstOrThrow({
        where: { processId, action: 'OCR_REQUEUED' },
      }),
      prisma.auditLog.findFirstOrThrow({
        where: {
          organizationId: user.organizationId,
          entityType: 'LeadDocument',
          entityId: documentId,
          action: 'OCR_REQUEUED',
        },
      }),
    ]);
    expect(document).toMatchObject({
      ocrStatus: 'PENDING',
      ocrProvider: null,
      extractedText: null,
      extractedData: null,
      confidence: null,
    });
    expect(job).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      processedAt: null,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
    });
    expect(history.after).toMatchObject({ documentId, previousJobId: jobId });
    expect(audit).toMatchObject({ entityId: documentId });
  });

  test('rejects a duplicate retry while the OCR job is pending', async () => {
    await expect(
      new ProcessesService().retryOcr(user, documentId),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
