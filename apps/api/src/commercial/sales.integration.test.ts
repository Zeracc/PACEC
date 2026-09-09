import { resolve } from 'node:path';

import { disconnectPrisma, getPrismaClient } from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import type { AuthenticatedUser } from '../auth/types.js';
import { OnboardingService } from '../onboarding/onboarding.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { SalesService } from './sales.service.js';
import { CommercialSettingsService } from './settings.service.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

let user: AuthenticatedUser;
let leadId = '';
let mediaId = '';
let serviceId = '';
let requirementId = '';
let saleId = '';
let paymentReference = '';
let onboardingToken = '';
let businessProcessId = '';
const onboardingService = new OnboardingService({
  storePortalUpload: async (input: { bytes: Uint8Array }) => ({
    storageKey: `test/${Buffer.from(input.bytes).toString('hex')}`,
    sizeBytes: input.bytes.byteLength,
    sha256: Buffer.from(input.bytes)
      .toString('hex')
      .padEnd(64, '0')
      .slice(0, 64),
  }),
} as never);

beforeAll(async () => {
  const prisma = getPrismaClient();
  await prisma.organization.deleteMany();
  const organization = await prisma.organization.create({
    data: { name: 'Sales test', slug: 'sales-test' },
  });
  const storedUser = await prisma.user.create({
    data: {
      organizationId: organization.id,
      name: 'Sales manager',
      email: 'sales@pacec.test',
      passwordHash: 'not-used',
      role: 'MANAGER',
    },
  });
  user = {
    id: storedUser.id,
    organizationId: organization.id,
    role: 'MANAGER',
    sessionId: 'test-session',
    email: storedUser.email,
    name: storedUser.name,
  };
  const settings = new CommercialSettingsService();
  const service = await settings.createService(user, {
    name: 'Contabilidade mensal',
    qualificationFields: ['activity'],
    amountInCents: 49_900,
    setupFeeInCents: 10_000,
    billingCycle: 'MONTHLY',
  });
  serviceId = service.id;
  const requirement = await settings.createDocumentRequirement(
    user,
    serviceId,
    {
      code: 'contrato_social',
      name: 'Contrato social',
      isRequired: true,
      ocrEnabled: true,
      acceptedMimeTypes: ['application/pdf'],
      position: 1,
    },
  );
  requirementId = requirement.id;
  await settings.createDocumentRequirement(user, serviceId, {
    code: 'estado_civil',
    name: 'Estado civil',
    isRequired: true,
    ocrEnabled: false,
    acceptedMimeTypes: [],
    position: 2,
  });
  const pipeline = await prisma.pipeline.create({
    data: {
      organizationId: organization.id,
      name: 'Commercial',
      isDefault: true,
    },
  });
  const stage = await prisma.pipelineStage.create({
    data: {
      organizationId: organization.id,
      pipelineId: pipeline.id,
      name: 'Qualified',
      position: 1,
    },
  });
  const contact = await prisma.contact.create({
    data: {
      organizationId: organization.id,
      name: 'First customer',
      phone: '+5511999990000',
    },
  });
  const instance = await prisma.whatsAppInstance.create({
    data: {
      organizationId: organization.id,
      provider: 'UAZAPI',
      externalInstanceId: 'sales-instance',
      displayName: 'Sales instance',
    },
  });
  const lead = await prisma.lead.create({
    data: {
      organizationId: organization.id,
      contactId: contact.id,
      serviceId,
      pipelineStageId: stage.id,
      status: 'QUALIFIED',
    },
  });
  leadId = lead.id;
  const conversation = await prisma.conversation.create({
    data: {
      organizationId: organization.id,
      contactId: contact.id,
      leadId,
      whatsappInstanceId: instance.id,
      lastMessageAt: new Date(),
    },
  });
  const message = await prisma.message.create({
    data: {
      organizationId: organization.id,
      conversationId: conversation.id,
      whatsappInstanceId: instance.id,
      providerMessageId: 'sales-document-message',
      direction: 'INBOUND',
      type: 'DOCUMENT',
      status: 'DELIVERED',
    },
  });
  const media = await prisma.messageMedia.create({
    data: {
      organizationId: organization.id,
      messageId: message.id,
      providerMediaId: 'sales-document-media',
      mimeType: 'application/pdf',
      fileName: 'contrato-social.pdf',
      status: 'STORED',
    },
  });
  mediaId = media.id;
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('proposal, first sale and OCR-ready document flow', () => {
  test('freezes the current price, sends a proposal and records the sale', async () => {
    const sales = new SalesService();
    const proposal = await sales.createProposal(user, leadId, {
      discountInCents: 5_000,
      validUntil: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
    });
    expect(proposal).toMatchObject({
      serviceId,
      status: 'DRAFT',
      amountInCents: 49_900,
      setupFeeInCents: 10_000,
      discountInCents: 5_000,
      firstChargeAmountInCents: 54_900,
      billingCycle: 'MONTHLY',
    });

    await sales.sendProposal(user, proposal.id);
    const sent = await getPrismaClient().proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(sent.status).toBe('SENT');
    expect(
      await getPrismaClient().outboxMessage.findFirst({
        where: { organizationId: user.organizationId, type: 'WHATSAPP_SEND' },
      }),
    ).not.toBeNull();

    const sale = await sales.acceptProposal(user, proposal.id);
    saleId = sale.id;
    paymentReference = sale.payment.externalReference;
    expect(sale).toMatchObject({
      leadId,
      paymentStatus: 'PENDING',
      firstChargeAmountInCents: 54_900,
      recurringAmountInCents: 49_900,
    });
    expect(
      await getPrismaClient().lead.findUniqueOrThrow({ where: { id: leadId } }),
    ).toMatchObject({ status: 'WON', automationActive: false });
    expect(
      await getPrismaClient().businessProcess.count({
        where: { saleId: sale.id },
      }),
    ).toBe(0);
    const payments = new PaymentsService(
      undefined,
      undefined,
      onboardingService,
    );
    const confirmation = await payments.confirmMockCheckout(
      sale.payment.externalReference,
    );
    const duplicate = await payments.confirmMockCheckout(
      sale.payment.externalReference,
    );
    expect(confirmation).toMatchObject({
      duplicate: false,
      status: 'PAID',
      processId: expect.any(String),
    });
    expect(duplicate).toMatchObject({ duplicate: true });
    expect(
      await getPrismaClient().sale.findUniqueOrThrow({
        where: { id: sale.id },
      }),
    ).toMatchObject({ paymentStatus: 'PAID', paidAt: expect.any(Date) });
    expect(
      await getPrismaClient().payment.count({
        where: { proposalId: sale.proposalId, status: 'PAID' },
      }),
    ).toBe(1);
    const process = await getPrismaClient().businessProcess.findUniqueOrThrow({
      where: { saleId: sale.id },
    });
    businessProcessId = process.id;
    expect(process).toMatchObject({
      leadId,
      saleId: sale.id,
      status: 'AWAITING_DOCUMENTS',
    });
    expect(
      await getPrismaClient().businessProcess.count({
        where: { saleId: sale.id },
      }),
    ).toBe(1);
    expect(
      await getPrismaClient().processChecklistItem.count({
        where: { processId: process.id, status: 'REQUESTED' },
      }),
    ).toBe(0);
    const onboarding = await getPrismaClient().companyOnboarding.findUnique({
      where: { processId: process.id },
    });
    expect(onboarding).toMatchObject({
      saleId: sale.id,
      leadId,
      status: 'PENDING',
      publicTokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    const onboardingRequest = await getPrismaClient().outboxMessage.findFirst({
      where: {
        organizationId: user.organizationId,
        type: 'WHATSAPP_SEND',
        payload: {
          path: ['content', 'text'],
          string_contains: '/cadastro/',
        },
      },
    });
    expect(onboardingRequest).not.toBeNull();
    const releaseText = String(
      (onboardingRequest?.payload as { content: { text: string } }).content
        .text,
    );
    onboardingToken =
      releaseText.match(/\/cadastro\/([A-Za-z0-9_-]+)/)?.[1] ?? '';
    expect(onboardingRequest?.payload).toMatchObject({
      content: {
        text: expect.stringContaining('documentos de todos os sócios'),
      },
    });
    expect(onboardingToken).not.toBe('');
    expect(
      await getPrismaClient().outboxMessage.count({
        where: {
          organizationId: user.organizationId,
          payload: {
            path: ['content', 'text'],
            string_contains: 'CÓPIAS LEGÍVEIS DOS DOCUMENTOS',
          },
        },
      }),
    ).toBe(0);
  }, 30_000);

  test('completes the public onboarding, correction and approval flow', async () => {
    await onboardingService.updateCompany(onboardingToken, {
      desiredCompanyName: 'Empresa de Teste Ltda',
      primaryActivity: 'Serviços contábeis',
      secondaryActivities: ['Consultoria'],
      businessAddress: 'Rua Um, 10',
      businessCity: 'São Paulo',
      businessState: 'SP',
      capitalSocialInCents: 100_000,
      observations: 'Cadastro de integração',
    });
    let publicView = await onboardingService.createPartner(onboardingToken, {
      name: 'Maria da Silva',
      cpf: '529.982.247-25',
      rg: '12.345.678-9',
      maritalStatus: 'Solteira',
      profession: 'Contadora',
      email: 'maria@example.com',
      phone: '(11) 99999-9999',
      residentialAddress: 'Rua Dois, 20',
      participationPercentage: 50,
    });
    const partnerId = publicView.partners[0]!.id;
    publicView = await onboardingService.createPartner(onboardingToken, {
      name: 'João dos Santos',
      cpf: '111.444.777-35',
      rg: '98.765.432-1',
      maritalStatus: 'Casado',
      profession: 'Administrador',
      email: 'joao@example.com',
      phone: '(11) 98888-7777',
      residentialAddress: 'Rua Três, 30',
      participationPercentage: 50,
    });
    const secondPartnerId = publicView.partners[1]!.id;
    expect(publicView.partners).toMatchObject([
      { id: partnerId, name: 'Maria da Silva', participationPercentage: 50 },
      {
        id: secondPartnerId,
        name: 'João dos Santos',
        participationPercentage: 50,
      },
    ]);
    expect(
      await getPrismaClient().processChecklistItem.findFirstOrThrow({
        where: { processId: businessProcessId, code: 'estado_civil' },
      }),
    ).toMatchObject({
      status: 'UNDER_REVIEW',
      notes: expect.stringContaining('aguardando conferência'),
    });
    publicView = await onboardingService.uploadDocument(
      onboardingToken,
      secondPartnerId,
      'IDENTITY',
      {
        buffer: Buffer.from('identity-partner-two'),
        mimetype: 'application/pdf',
        originalname: 'rg-joao.pdf',
        size: 20,
      },
    );
    expect(publicView.partners[0]?.documents).toHaveLength(0);
    expect(publicView.partners[1]?.documents).toMatchObject([
      { type: 'IDENTITY', fileName: 'rg-joao.pdf' },
    ]);
    publicView = await onboardingService.uploadDocument(
      onboardingToken,
      secondPartnerId,
      'ADDRESS_PROOF',
      {
        buffer: Buffer.from('address-partner-two'),
        mimetype: 'image/jpeg',
        originalname: 'comprovante-joao.jpg',
        size: 19,
      },
    );
    await onboardingService.uploadDocument(
      onboardingToken,
      partnerId,
      'IDENTITY',
      {
        buffer: Buffer.from('identity-one'),
        mimetype: 'application/pdf',
        originalname: 'cnh.pdf',
        size: 12,
      },
    );
    publicView = await onboardingService.uploadDocument(
      onboardingToken,
      partnerId,
      'ADDRESS_PROOF',
      {
        buffer: Buffer.from('address-one'),
        mimetype: 'image/jpeg',
        originalname: 'comprovante.jpg',
        size: 11,
      },
    );
    expect(publicView.partners).toHaveLength(2);
    expect(publicView.progress).toMatchObject({ complete: true, missing: [] });
    const submitted = await onboardingService.submit(onboardingToken, true);
    expect(submitted).toMatchObject({ status: 'SUBMITTED' });
    expect(await onboardingService.submit(onboardingToken, true)).toMatchObject(
      {
        duplicate: true,
      },
    );

    const onboardingId = publicView.id;
    await onboardingService.updateStatus(user, onboardingId, 'UNDER_REVIEW');
    let internal = await onboardingService.details(user, onboardingId);
    const rejected = internal.documents.find(
      (document) =>
        document.type === 'IDENTITY' && document.partnerId === partnerId,
    )!;
    await onboardingService.reviewDocument(user, onboardingId, rejected.id, {
      status: 'REJECTED',
      reason: 'A cópia da CNH está ilegível.',
    });
    expect(
      await getPrismaClient().leadDocument.findUniqueOrThrow({
        where: { id: rejected.leadDocumentId },
      }),
    ).toMatchObject({
      status: 'REJECTED',
      reviewNotes: 'A cópia da CNH está ilegível.',
      reviewedByUserId: user.id,
    });
    expect((await onboardingService.details(user, onboardingId)).status).toBe(
      'CHANGES_REQUESTED',
    );
    let oldTokenRejected = false;
    try {
      await onboardingService.getPublic(onboardingToken);
    } catch {
      oldTokenRejected = true;
    }
    expect(oldTokenRejected).toBe(true);
    const correctionMessage =
      await getPrismaClient().outboxMessage.findFirstOrThrow({
        where: {
          organizationId: user.organizationId,
          payload: {
            path: ['content', 'text'],
            string_contains: 'CNH está ilegível',
          },
        },
        orderBy: { createdAt: 'desc' },
      });
    onboardingToken =
      (
        correctionMessage.payload as { content: { text: string } }
      ).content.text.match(/\/cadastro\/([A-Za-z0-9_-]+)/)?.[1] ?? '';
    expect(onboardingToken).not.toBe('');
    await onboardingService.uploadDocument(
      onboardingToken,
      partnerId,
      'IDENTITY',
      {
        buffer: Buffer.from('identity-two'),
        mimetype: 'application/pdf',
        originalname: 'cnh-legivel.pdf',
        size: 12,
      },
    );
    await onboardingService.submit(onboardingToken, true);
    await onboardingService.updateStatus(user, onboardingId, 'UNDER_REVIEW');
    internal = await onboardingService.details(user, onboardingId);
    await getPrismaClient().leadDocument.updateMany({
      where: {
        id: {
          in: internal.documents.map((document) => document.leadDocumentId),
        },
      },
      data: { ocrStatus: 'COMPLETED' },
    });
    for (const document of internal.documents) {
      await onboardingService.reviewDocument(user, onboardingId, document.id, {
        status: 'APPROVED',
      });
    }
    expect(
      (await onboardingService.updateStatus(user, onboardingId, 'APPROVED'))
        .status,
    ).toBe('APPROVED');
    expect(
      await getPrismaClient().processChecklistItem.findFirstOrThrow({
        where: { processId: businessProcessId, code: 'estado_civil' },
      }),
    ).toMatchObject({ status: 'APPROVED' });
  }, 30_000);

  test('classifies a WhatsApp attachment and preserves the OCR boundary', async () => {
    const sales = new SalesService();
    const document = await sales.attachDocument(user, leadId, {
      messageMediaId: mediaId,
      requirementId,
    });
    expect(document).toMatchObject({
      leadId,
      documentType: 'Contrato social',
      status: 'RECEIVED',
      ocrStatus: 'NOT_REQUESTED',
      messageMedia: { id: mediaId },
      requirement: {
        id: requirementId,
        isRequired: true,
        ocrEnabled: true,
      },
    });

    await sales.reviewDocument(user, document.id, { status: 'VALIDATED' });
    expect(
      await getPrismaClient().leadDocument.findUniqueOrThrow({
        where: { id: document.id },
      }),
    ).toMatchObject({ status: 'VALIDATED', ocrStatus: 'NOT_REQUESTED' });
  });

  test('locks an existing process after a payment refund', async () => {
    const payments = new PaymentsService();
    await payments.handleWebhook(
      'mock',
      {
        eventId: 'payment-refunded-once',
        externalPaymentId: paymentReference,
        status: 'REFUNDED',
        confirmedAt: new Date().toISOString(),
      },
      'local-mock-payment-webhook-secret',
    );
    expect(
      await getPrismaClient().sale.findUniqueOrThrow({ where: { id: saleId } }),
    ).toMatchObject({ paymentStatus: 'REFUNDED' });
  }, 30_000);
});
