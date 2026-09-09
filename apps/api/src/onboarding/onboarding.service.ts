import { createHash, randomBytes, randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  type CompanyOnboardingStatus,
  createRepositories,
  getPrismaClient,
  type OnboardingDocumentType,
  Prisma,
  type Repositories,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';

import type { AuthenticatedUser } from '../auth/types.js';
import { MediaStorageService } from '../whatsapp/media-storage.service.js';
import { onboardingChecklistState } from './onboarding-checklist.js';
import { onboardingMessages } from './onboarding-messages.js';
import {
  cleanText,
  onboardingDocumentTypes,
  safeFileName,
  validatePartner,
} from './onboarding-validation.js';

type PortalFile = {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
};

const editableStatuses: CompanyOnboardingStatus[] = [
  'PENDING',
  'IN_PROGRESS',
  'CHANGES_REQUESTED',
];

type OnboardingPartnerWithDocuments = {
  id: string;
  position: number;
  participationBasisPoints: number;
  documents: Array<{
    type: OnboardingDocumentType;
    isCurrent: boolean;
  }>;
};

function isPartnerDocumentSetComplete(partner: OnboardingPartnerWithDocuments) {
  return onboardingDocumentTypes.every((type) =>
    partner.documents.some(
      (document) => document.type === type && document.isCurrent,
    ),
  );
}

@Injectable()
export class OnboardingService {
  constructor(private readonly mediaStorage: MediaStorageService) {}

  async createAfterPayment(
    repositories: Repositories,
    input: {
      organizationId: string;
      processId: string;
      saleId: string;
      leadId: string;
    },
  ) {
    const scope = { organizationId: input.organizationId };
    const existing = await repositories.companyOnboardings.findByProcess(
      scope,
      input.processId,
    );
    if (existing) return { onboarding: existing, created: false as const };
    const token = this.newToken();
    const onboarding = await repositories.companyOnboardings.create(scope, {
      processId: input.processId,
      saleId: input.saleId,
      leadId: input.leadId,
      publicTokenHash: this.hash(token),
      publicTokenExpiresAt: this.expiresAt(),
    });
    await repositories.companyOnboardings.recordHistory(scope, onboarding.id, {
      actorType: 'SYSTEM',
      action: 'ONBOARDING_CREATED_AFTER_PAYMENT',
    });
    return { onboarding, token, created: true as const };
  }

  async sendReleasedMessage(
    repositories: Repositories,
    input: {
      organizationId: string;
      lead: {
        id: string;
        contact: { phone: string };
        conversations: Array<{
          id: string;
          status: string;
          whatsappInstance: null | {
            id: string;
            provider: string;
            externalInstanceId: string;
          };
        }>;
      };
      token: string;
    },
  ) {
    return this.enqueueWhatsApp(
      repositories,
      input.organizationId,
      input.lead,
      onboardingMessages.released(this.publicUrl(input.token)),
    );
  }

  async getPublic(token: string) {
    return this.publicView(await this.resolveToken(token));
  }

  async updateCompany(
    token: string,
    input: Record<string, unknown>,
    options: { partial?: boolean } = {},
  ) {
    const onboarding = await this.resolveEditable(token);
    const data: Parameters<Repositories['companyOnboardings']['update']>[2] =
      {};
    const assignText = (
      key:
        | 'desiredCompanyName'
        | 'primaryActivity'
        | 'businessAddress'
        | 'businessCity',
      max: number,
    ) => {
      if (!options.partial || input[key] !== undefined)
        data[key] = cleanText(input[key], key, max);
    };
    assignText('desiredCompanyName', 200);
    assignText('primaryActivity', 500);
    assignText('businessAddress', 500);
    assignText('businessCity', 120);
    if (!options.partial || input.businessState !== undefined) {
      data.businessState = cleanText(
        input.businessState,
        'businessState',
        2,
      ).toUpperCase();
    }
    if (!options.partial || input.secondaryActivities !== undefined) {
      data.secondaryActivities = (
        Array.isArray(input.secondaryActivities)
          ? input.secondaryActivities.map((value) =>
              cleanText(value, 'secondaryActivities', 200),
            )
          : []
      ) as Prisma.InputJsonValue;
    }
    if (!options.partial || input.capitalSocialInCents !== undefined) {
      const capital = Number(input.capitalSocialInCents);
      if (!Number.isInteger(capital) || capital <= 0) {
        throw new BadRequestException(
          'Capital social must be greater than zero.',
        );
      }
      data.capitalSocialInCents = capital;
    }
    if (!options.partial || input.observations !== undefined) {
      data.observations =
        typeof input.observations === 'string' && input.observations.trim()
          ? cleanText(input.observations, 'observations', 2_000)
          : null;
    }
    await withTransaction(async (repositories) => {
      const scope = { organizationId: onboarding.organizationId };
      await repositories.companyOnboardings.update(scope, onboarding.id, {
        ...data,
        status: 'IN_PROGRESS',
      });
      await repositories.companyOnboardings.resolveIssues(
        scope,
        onboarding.id,
        {
          partnerId: null,
          documentId: null,
          fieldKeys: Object.keys(data),
        },
      );
      await this.synchronizeChecklist(repositories, scope, onboarding.id);
      await repositories.companyOnboardings.recordHistory(
        scope,
        onboarding.id,
        {
          actorType: 'PUBLIC_TOKEN',
          action: 'COMPANY_DRAFT_SAVED',
          metadata: { fields: Object.keys(data) },
        },
      );
    });
    return this.getPublic(token);
  }

  async createPartner(token: string, input: Record<string, unknown>) {
    const onboarding = await this.resolveEditable(token);
    const data = validatePartner(input);
    const currentParticipation = onboarding.partners.reduce(
      (sum, partner) => sum + partner.participationBasisPoints,
      0,
    );
    if (currentParticipation + data.participationBasisPoints > 10_000) {
      throw new ConflictException({
        code: 'ONBOARDING_PARTICIPATION_EXCEEDS_TOTAL',
        field: 'participationPercentage',
        message: 'A participação societária total não pode ultrapassar 100%.',
      });
    }
    try {
      await withTransaction(async (repositories) => {
        const scope = { organizationId: onboarding.organizationId };
        await repositories.companyOnboardings.createPartner(
          scope,
          onboarding.id,
          { ...data, position: onboarding.partners.length },
        );
        await repositories.companyOnboardings.update(scope, onboarding.id, {
          status: 'IN_PROGRESS',
        });
        await this.synchronizeChecklist(repositories, scope, onboarding.id);
        await repositories.companyOnboardings.recordHistory(
          scope,
          onboarding.id,
          {
            actorType: 'PUBLIC_TOKEN',
            action: 'PARTNER_ADDED',
          },
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'ONBOARDING_CPF_DUPLICATE',
          field: 'cpf',
          message: 'Este CPF já foi cadastrado neste fluxo.',
        });
      }
      throw error;
    }
    return this.getPublic(token);
  }

  async updatePartner(
    token: string,
    partnerId: string,
    input: Record<string, unknown>,
  ) {
    const onboarding = await this.resolveEditable(token);
    const partner = onboarding.partners.find(
      (candidate) => candidate.id === partnerId,
    );
    if (!partner) throw new NotFoundException('Partner not found.');
    const data = validatePartner(input);
    const otherParticipation = onboarding.partners.reduce(
      (sum, candidate) =>
        sum +
        (candidate.id === partnerId ? 0 : candidate.participationBasisPoints),
      0,
    );
    if (otherParticipation + data.participationBasisPoints > 10_000) {
      throw new ConflictException({
        code: 'ONBOARDING_PARTICIPATION_EXCEEDS_TOTAL',
        field: 'participationPercentage',
        message: 'A participação societária total não pode ultrapassar 100%.',
      });
    }
    try {
      await withTransaction(async (repositories) => {
        const scope = { organizationId: onboarding.organizationId };
        const updated = await repositories.companyOnboardings.updatePartner(
          scope,
          onboarding.id,
          partnerId,
          data,
        );
        if (!updated.count) throw new NotFoundException('Partner not found.');
        await repositories.companyOnboardings.resolveIssues(
          scope,
          onboarding.id,
          {
            partnerId,
            documentId: null,
          },
        );
        await this.synchronizeChecklist(repositories, scope, onboarding.id);
        await repositories.companyOnboardings.recordHistory(
          scope,
          onboarding.id,
          {
            actorType: 'PUBLIC_TOKEN',
            action: 'PARTNER_UPDATED',
            metadata: { partnerId },
          },
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'ONBOARDING_CPF_DUPLICATE',
          field: 'cpf',
          message: 'Este CPF já foi cadastrado neste fluxo.',
        });
      }
      throw error;
    }
    return this.getPublic(token);
  }

  async deletePartner(token: string, partnerId: string) {
    const onboarding = await this.resolveEditable(token);
    if (onboarding.partners.length <= 1) {
      throw new ConflictException('At least one partner is required.');
    }
    if (onboarding.partners.at(-1)?.id !== partnerId) {
      throw new ConflictException(
        'Para preservar a ordem do cadastro, remova primeiro o último sócio.',
      );
    }
    await withTransaction(async (repositories) => {
      const scope = { organizationId: onboarding.organizationId };
      const deleted = await repositories.companyOnboardings.deletePartner(
        scope,
        onboarding.id,
        partnerId,
      );
      if (!deleted.count) throw new NotFoundException('Partner not found.');
      await this.synchronizeChecklist(repositories, scope, onboarding.id);
      await repositories.companyOnboardings.recordHistory(
        scope,
        onboarding.id,
        {
          actorType: 'PUBLIC_TOKEN',
          action: 'PARTNER_REMOVED',
        },
      );
    });
    return this.getPublic(token);
  }

  async uploadDocument(
    token: string,
    partnerId: string,
    typeValue: string,
    file?: PortalFile,
  ) {
    const onboarding = await this.resolveEditable(token);
    const type = typeValue as OnboardingDocumentType;
    if (!onboardingDocumentTypes.includes(type)) {
      throw new BadRequestException('Document type is invalid.');
    }
    if (!file) throw new BadRequestException('Document file is required.');
    const partner = onboarding.partners.find(
      (candidate) => candidate.id === partnerId,
    );
    if (!partner) throw new NotFoundException('Partner not found.');
    const fileName = safeFileName(file.originalname);
    let stored;
    try {
      stored = await this.mediaStorage.storePortalUpload({
        organizationId: onboarding.organizationId,
        bytes: file.buffer,
        mimeType: file.mimetype,
        fileName,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'UPLOAD_FAILED';
      if (
        [
          'UNSUPPORTED_MEDIA_TYPE',
          'EMPTY_MEDIA',
          'MEDIA_TOO_LARGE',
          'MEDIA_SIGNATURE_MISMATCH',
        ].includes(code)
      ) {
        throw new BadRequestException(code);
      }
      logger.error('onboarding.upload.failed', {
        onboardingId: onboarding.id,
        partnerId,
        documentType: type,
        errorCode: code,
      });
      throw new ServiceUnavailableException(
        'Document storage is temporarily unavailable.',
      );
    }
    const repositories = createRepositories(getPrismaClient());
    const scope = { organizationId: onboarding.organizationId };
    const current = await repositories.companyOnboardings.findCurrentDocument(
      scope,
      partnerId,
      type,
    );
    if (current?.sha256 === stored.sha256) return this.getPublic(token);
    const conversation = onboarding.lead.conversations.find(
      (candidate) => candidate.status !== 'CLOSED',
    );
    if (!conversation)
      throw new ConflictException('Active lead conversation is required.');
    await withTransaction(async (transactionRepositories) => {
      if (current) {
        await transactionRepositories.companyOnboardings.replaceCurrentDocument(
          scope,
          partnerId,
          type,
        );
      }
      const message = await transactionRepositories.messages.create(scope, {
        conversationId: conversation.id,
        whatsappInstanceId: conversation.whatsappInstance?.id,
        clientMessageId: randomUUID(),
        direction: 'INBOUND',
        type: 'DOCUMENT',
        status: 'DELIVERED',
        content: 'Documento enviado pelo portal seguro.',
      });
      const media = await transactionRepositories.messageMedia.create(scope, {
        messageId: message.id,
        storageKey: stored.storageKey,
        status: 'AVAILABLE',
        mimeType: file.mimetype,
        fileName,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
        source: 'PANEL',
      });
      const checklist = onboarding.process.checklist.find((item) =>
        type === 'IDENTITY'
          ? item.code === 'documento_pessoal'
          : item.code === 'comprovante_endereco',
      );
      const leadDocument = await transactionRepositories.leadDocuments.create(
        scope,
        {
          leadId: onboarding.leadId,
          messageMediaId: media.id,
          processId: onboarding.processId,
          checklistItemId: checklist?.id,
          requirementId: checklist?.requirementId ?? undefined,
          personName: partner.name,
          documentType:
            type === 'IDENTITY'
              ? 'Documento de identificação'
              : 'Comprovante de endereço',
          ocrStatus: 'PENDING',
        },
      );
      const document =
        await transactionRepositories.companyOnboardings.createDocument(scope, {
          onboardingId: onboarding.id,
          partnerId,
          messageMediaId: media.id,
          leadDocumentId: leadDocument.id,
          type,
          fileName,
          mimeType: file.mimetype,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        });
      await transactionRepositories.outbox.enqueue(scope, {
        type: 'OCR_PROCESS',
        payload: {
          organizationId: onboarding.organizationId,
          documentId: leadDocument.id,
        },
      });
      await transactionRepositories.companyOnboardings.update(
        scope,
        onboarding.id,
        {
          status: 'IN_PROGRESS',
        },
      );
      await transactionRepositories.companyOnboardings.resolveIssues(
        scope,
        onboarding.id,
        {
          partnerId,
          documentId: current?.id,
        },
      );
      await this.synchronizeChecklist(
        transactionRepositories,
        scope,
        onboarding.id,
      );
      await transactionRepositories.companyOnboardings.recordHistory(
        scope,
        onboarding.id,
        {
          actorType: 'PUBLIC_TOKEN',
          action: current ? 'DOCUMENT_REPLACED' : 'DOCUMENT_UPLOADED',
          metadata: { partnerId, documentId: document.id, type },
        },
      );
    });
    return this.getPublic(token);
  }

  async submit(token: string, truthAccepted: boolean) {
    const onboarding = await this.resolveToken(token);
    if (
      ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'COMPLETED'].includes(
        onboarding.status,
      )
    ) {
      return { duplicate: true, onboarding: this.publicView(onboarding) };
    }
    if (!truthAccepted)
      throw new BadRequestException('Truth declaration is required.');
    const errors = this.completenessErrors(onboarding);
    if (errors.length)
      throw new BadRequestException({
        message: 'Onboarding is incomplete.',
        errors,
      });
    await withTransaction(async (repositories) => {
      const scope = { organizationId: onboarding.organizationId };
      await repositories.companyOnboardings.update(scope, onboarding.id, {
        status: 'SUBMITTED',
        truthAcceptedAt: new Date(),
        submittedAt: new Date(),
      });
      await repositories.businessProcesses.update(scope, onboarding.processId, {
        status: 'DOCUMENTS_UNDER_REVIEW',
        corporateData: this.corporateData(onboarding),
      });
      await this.synchronizeChecklist(repositories, scope, onboarding.id);
      await repositories.followUps.cancelPendingForLead(
        scope,
        onboarding.leadId,
        'ONBOARDING_SUBMITTED',
        'ONBOARDING_INCOMPLETE',
      );
      const recipients =
        await repositories.users.listNotificationRecipients(scope);
      if (recipients.length) {
        await repositories.notifications.createMany(scope, {
          userIds: recipients.map((recipient) => recipient.id),
          type: 'ONBOARDING_SUBMITTED',
          entityType: 'CompanyOnboarding',
          entityId: onboarding.id,
          title: 'Novo cadastro societário aguardando conferência.',
        });
      }
      await repositories.companyOnboardings.recordHistory(
        scope,
        onboarding.id,
        {
          actorType: 'PUBLIC_TOKEN',
          action: 'ONBOARDING_SUBMITTED',
        },
      );
      await this.enqueueWhatsApp(
        repositories,
        onboarding.organizationId,
        onboarding.lead,
        onboardingMessages.received,
      );
    });
    return this.getPublic(token);
  }

  list(user: AuthenticatedUser, status?: CompanyOnboardingStatus) {
    return createRepositories(getPrismaClient()).companyOnboardings.list(
      { organizationId: user.organizationId },
      status,
    );
  }

  async details(user: AuthenticatedUser, id: string) {
    const result = await createRepositories(
      getPrismaClient(),
    ).companyOnboardings.findById({ organizationId: user.organizationId }, id);
    if (!result) throw new NotFoundException('Onboarding not found.');
    return result;
  }

  async createIssue(
    user: AuthenticatedUser,
    id: string,
    input: Record<string, unknown>,
  ) {
    const onboarding = await this.details(user, id);
    const description = cleanText(input.description, 'description', 1_000);
    const partnerId =
      typeof input.partnerId === 'string' ? input.partnerId : undefined;
    const documentId =
      typeof input.documentId === 'string' ? input.documentId : undefined;
    const fieldKey =
      typeof input.fieldKey === 'string'
        ? cleanText(input.fieldKey, 'fieldKey', 100)
        : undefined;
    if (
      partnerId &&
      !onboarding.partners.some((partner) => partner.id === partnerId)
    ) {
      throw new BadRequestException('Partner does not belong to onboarding.');
    }
    if (
      documentId &&
      !onboarding.documents.some((document) => document.id === documentId)
    ) {
      throw new BadRequestException('Document does not belong to onboarding.');
    }
    const token = this.newToken();
    await withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      await repositories.companyOnboardings.createIssue(scope, id, {
        partnerId,
        documentId,
        fieldKey,
        description,
        requestedByUserId: user.id,
      });
      if (documentId) {
        await repositories.companyOnboardings.updateDocument(
          scope,
          id,
          documentId,
          {
            status: 'REJECTED',
            rejectionReason: description,
            reviewedAt: new Date(),
          },
        );
        const document = onboarding.documents.find(
          (candidate) => candidate.id === documentId,
        );
        if (document) {
          await repositories.leadDocuments.review(
            scope,
            document.leadDocumentId,
            'REJECTED',
            {
              notes: description,
              reviewedByUserId: user.id,
            },
          );
        }
      }
      await repositories.companyOnboardings.update(scope, id, {
        status: 'CHANGES_REQUESTED',
        publicTokenHash: this.hash(token),
        publicTokenExpiresAt: this.expiresAt(),
      });
      await repositories.businessProcesses.update(scope, onboarding.processId, {
        status: 'DOCUMENTS_PENDING',
      });
      await this.synchronizeChecklist(repositories, scope, id);
      await repositories.companyOnboardings.recordHistory(scope, id, {
        actorType: 'USER',
        userId: user.id,
        action: 'CHANGES_REQUESTED',
        metadata: { partnerId, documentId, fieldKey },
      });
      await this.enqueueWhatsApp(
        repositories,
        user.organizationId,
        onboarding.lead,
        onboardingMessages.issue(description, this.publicUrl(token)),
      );
    });
    return this.details(user, id);
  }

  async reviewDocument(
    user: AuthenticatedUser,
    onboardingId: string,
    documentId: string,
    input: { status?: 'APPROVED' | 'REJECTED'; reason?: string },
  ) {
    const onboarding = await this.details(user, onboardingId);
    const document = onboarding.documents.find(
      (candidate) => candidate.id === documentId,
    );
    if (!document) throw new NotFoundException('Document not found.');
    if (!input.status || !['APPROVED', 'REJECTED'].includes(input.status)) {
      throw new BadRequestException('Status de revisão do documento inválido.');
    }
    if (document.status !== 'PENDING_REVIEW') {
      throw new ConflictException('Este documento já foi revisado.');
    }
    if (
      input.status === 'APPROVED' &&
      !['COMPLETED', 'NOT_REQUESTED'].includes(document.leadDocument.ocrStatus)
    ) {
      throw new ConflictException(
        'A leitura OCR ainda não está pronta para aprovação.',
      );
    }
    if (input.status === 'REJECTED') {
      return this.createIssue(user, onboardingId, {
        documentId,
        partnerId: document.partnerId,
        description: cleanText(input.reason, 'reason', 1_000),
      });
    }
    await withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      await repositories.companyOnboardings.updateDocument(
        scope,
        onboardingId,
        documentId,
        {
          status: 'APPROVED',
          rejectionReason: null,
          reviewedAt: new Date(),
        },
      );
      await repositories.leadDocuments.review(
        scope,
        document.leadDocumentId,
        'VALIDATED',
        {
          reviewedByUserId: user.id,
        },
      );
      await this.synchronizeChecklist(repositories, scope, onboardingId);
      await repositories.companyOnboardings.recordHistory(scope, onboardingId, {
        actorType: 'USER',
        userId: user.id,
        action: 'DOCUMENT_APPROVED',
        metadata: { documentId },
      });
    });
    return this.details(user, onboardingId);
  }

  async updateStatus(
    user: AuthenticatedUser,
    id: string,
    status: CompanyOnboardingStatus,
  ) {
    const onboarding = await this.details(user, id);
    const allowed: Partial<
      Record<CompanyOnboardingStatus, CompanyOnboardingStatus[]>
    > = {
      SUBMITTED: ['UNDER_REVIEW'],
      UNDER_REVIEW: ['APPROVED', 'CHANGES_REQUESTED'],
      APPROVED: ['COMPLETED'],
    };
    if (!allowed[onboarding.status]?.includes(status)) {
      throw new ConflictException(
        `Invalid onboarding transition: ${onboarding.status} -> ${status}.`,
      );
    }
    if (status === 'APPROVED') {
      const unapproved = onboarding.documents.filter(
        (document) => document.isCurrent && document.status !== 'APPROVED',
      );
      if (
        unapproved.length ||
        onboarding.issues.some((issue) => issue.status === 'OPEN')
      ) {
        throw new ConflictException(
          'Aprove todos os documentos e resolva as pendências antes de concluir.',
        );
      }
    }
    await withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      await repositories.companyOnboardings.update(scope, id, {
        status,
        approvedAt: status === 'APPROVED' ? new Date() : undefined,
        completedAt: status === 'COMPLETED' ? new Date() : undefined,
      });
      await this.synchronizeChecklist(repositories, scope, id);
      if (status === 'APPROVED') {
        await repositories.businessProcesses.update(
          scope,
          onboarding.processId,
          {
            status: 'READY_FOR_OPENING',
            corporateData: this.corporateData(onboarding),
          },
        );
        await this.enqueueWhatsApp(
          repositories,
          user.organizationId,
          onboarding.lead,
          onboardingMessages.approved,
        );
      } else if (status === 'COMPLETED') {
        await repositories.businessProcesses.update(
          scope,
          onboarding.processId,
          {
            status: 'COMPLETED',
            completedAt: new Date(),
          },
        );
        await this.enqueueWhatsApp(
          repositories,
          user.organizationId,
          onboarding.lead,
          onboardingMessages.completed,
        );
      }
      await repositories.companyOnboardings.recordHistory(scope, id, {
        actorType: 'USER',
        userId: user.id,
        action: `STATUS_${status}`,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'CompanyOnboarding',
        entityId: id,
        action: 'STATUS_CHANGED',
        before: { status: onboarding.status },
        after: { status },
      });
    });
    return this.details(user, id);
  }

  private async resolveToken(token: string) {
    if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) {
      throw new NotFoundException('Onboarding link is invalid.');
    }
    const onboarding = await createRepositories(
      getPrismaClient(),
    ).companyOnboardings.findByTokenHash(this.hash(token));
    if (!onboarding) throw new NotFoundException('Onboarding link is invalid.');
    if (onboarding.publicTokenExpiresAt <= new Date()) {
      throw new GoneException('Onboarding link has expired.');
    }
    return onboarding;
  }

  private async resolveEditable(token: string) {
    const onboarding = await this.resolveToken(token);
    if (!editableStatuses.includes(onboarding.status)) {
      throw new ConflictException('Onboarding is no longer editable.');
    }
    return onboarding;
  }

  private completenessErrors(
    onboarding: Awaited<ReturnType<OnboardingService['resolveToken']>>,
  ) {
    const errors: string[] = [];
    for (const field of [
      'desiredCompanyName',
      'primaryActivity',
      'businessAddress',
      'businessCity',
      'businessState',
      'capitalSocialInCents',
    ] as const) {
      if (!onboarding[field]) errors.push(field);
    }
    if (!onboarding.partners.length) errors.push('partners');
    const total = onboarding.partners.reduce(
      (sum, partner) => sum + partner.participationBasisPoints,
      0,
    );
    if (total !== 10_000) errors.push('participationPercentage');
    for (const partner of onboarding.partners) {
      for (const type of onboardingDocumentTypes) {
        if (
          !partner.documents.some(
            (document) => document.type === type && document.isCurrent,
          )
        ) {
          errors.push(`partner:${partner.id}:document:${type}`);
        }
      }
    }
    return errors;
  }

  private corporateData(
    onboarding: Awaited<ReturnType<OnboardingService['resolveToken']>>,
  ) {
    return {
      desiredCompanyName: onboarding.desiredCompanyName,
      primaryActivity: onboarding.primaryActivity,
      secondaryActivities: onboarding.secondaryActivities,
      businessAddress: onboarding.businessAddress,
      businessCity: onboarding.businessCity,
      businessState: onboarding.businessState,
      capitalSocialInCents: onboarding.capitalSocialInCents,
      observations: onboarding.observations,
      partners: onboarding.partners.map((partner) => ({
        id: partner.id,
        name: partner.name,
        cpf: partner.cpf,
        rg: partner.rg,
        maritalStatus: partner.maritalStatus,
        profession: partner.profession,
        email: partner.email,
        phone: partner.phone,
        residentialAddress: partner.residentialAddress,
        participationBasisPoints: partner.participationBasisPoints,
      })),
    } as Prisma.InputJsonValue;
  }

  private publicView(
    onboarding: Awaited<ReturnType<OnboardingService['resolveToken']>>,
  ) {
    const errors = this.completenessErrors(onboarding);
    return {
      id: onboarding.id,
      status: onboarding.status,
      expiresAt: onboarding.publicTokenExpiresAt,
      serviceName: onboarding.process.service.name,
      company: {
        desiredCompanyName: onboarding.desiredCompanyName,
        primaryActivity: onboarding.primaryActivity,
        secondaryActivities: onboarding.secondaryActivities ?? [],
        businessAddress: onboarding.businessAddress,
        businessCity: onboarding.businessCity,
        businessState: onboarding.businessState,
        capitalSocialInCents: onboarding.capitalSocialInCents,
        observations: onboarding.observations,
      },
      partners: onboarding.partners.map((partner) => ({
        id: partner.id,
        name: partner.name,
        cpf: partner.cpf,
        rg: partner.rg,
        maritalStatus: partner.maritalStatus,
        profession: partner.profession,
        email: partner.email,
        phone: partner.phone,
        residentialAddress: partner.residentialAddress,
        participationPercentage: partner.participationBasisPoints / 100,
        complete: isPartnerDocumentSetComplete(partner),
        documents: partner.documents.map((document) => ({
          id: document.id,
          type: document.type,
          status: document.status,
          fileName: document.fileName,
          ocrStatus: document.leadDocument.ocrStatus,
          rejectionReason: document.rejectionReason,
        })),
      })),
      issues: onboarding.issues
        .filter((issue) => issue.status === 'OPEN')
        .map((issue) => ({
          id: issue.id,
          partnerId: issue.partnerId,
          documentId: issue.documentId,
          fieldKey: issue.fieldKey,
          description: issue.description,
        })),
      progress: {
        complete: errors.length === 0,
        missing: errors,
      },
    };
  }

  private async enqueueWhatsApp(
    repositories: Repositories,
    organizationId: string,
    lead: {
      id: string;
      contact: { phone: string };
      conversations: Array<{
        id: string;
        status: string;
        whatsappInstance: null | {
          id: string;
          provider: string;
          externalInstanceId: string;
        };
      }>;
    },
    content: string,
  ) {
    const conversation = lead.conversations.find(
      (candidate) =>
        candidate.status !== 'CLOSED' && candidate.whatsappInstance,
    );
    if (!conversation?.whatsappInstance) return false;
    const clientMessageId = randomUUID();
    const message = await repositories.messages.create(
      { organizationId },
      {
        conversationId: conversation.id,
        whatsappInstanceId: conversation.whatsappInstance.id,
        clientMessageId,
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'QUEUED',
        content,
      },
    );
    await repositories.outbox.enqueue(
      { organizationId },
      {
        type: 'WHATSAPP_SEND',
        conversationId: conversation.id,
        messageId: message.id,
        payload: {
          organizationId,
          messageId: message.id,
          clientMessageId,
          recipientPhone: lead.contact.phone,
          content: { kind: 'text', text: content },
          provider: conversation.whatsappInstance.provider,
          externalInstanceId: conversation.whatsappInstance.externalInstanceId,
        },
      },
    );
    if (content.startsWith('Pagamento confirmado.')) {
      await repositories.followUps.schedule(
        { organizationId },
        {
          leadId: lead.id,
          conversationId: conversation.id,
          purpose: 'ONBOARDING_INCOMPLETE',
          deduplicationKey: `onboarding:${message.id}:incomplete`,
          scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
          content: 'ONBOARDING_INCOMPLETE',
        },
      );
    }
    return true;
  }

  private async synchronizeChecklist(
    repositories: Repositories,
    scope: { organizationId: string },
    onboardingId: string,
  ) {
    const current = await repositories.companyOnboardings.findById(
      scope,
      onboardingId,
    );
    if (!current) return;
    let synchronizedItems = 0;
    for (const item of current.process.checklist) {
      const synchronized = onboardingChecklistState(item, current);
      if (!synchronized) continue;
      await repositories.businessProcesses.updateItemStatus(
        scope,
        item.id,
        synchronized.status,
        {
          notes: synchronized.notes,
          rejectionReason: synchronized.rejectionReason,
        },
      );
      synchronizedItems += 1;
    }
    await repositories.businessProcesses.touch(scope, current.processId);
    logger.info('onboarding.checklist.synchronized', {
      onboardingId,
      processId: current.processId,
      synchronizedItems,
    });
  }

  private newToken() {
    return randomBytes(32).toString('base64url');
  }

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private expiresAt() {
    return new Date(
      Date.now() +
        Number(process.env.ONBOARDING_TOKEN_TTL_HOURS ?? 168) * 60 * 60 * 1_000,
    );
  }

  private publicUrl(token: string) {
    const publicAppUrl = process.env.PUBLIC_APP_URL ?? 'http://localhost:3000';
    return `${publicAppUrl.replace(/\/$/, '')}/cadastro/${token}`;
  }
}
