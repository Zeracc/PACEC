import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type BusinessProcessStatus,
  createRepositories,
  getPrismaClient,
  Prisma,
  type Repositories,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';

import type { AuthenticatedUser } from '../auth/types.js';
import {
  configuredFollowUpDelay,
  followUpRules,
  scheduleAfter,
} from '../followups/rules.js';

const activeStatuses: BusinessProcessStatus[] = [
  'AWAITING_DOCUMENTS',
  'DOCUMENTS_UNDER_REVIEW',
  'DOCUMENTS_PENDING',
  'READY_FOR_OPENING',
  'IN_OPENING',
  'IN_PROGRESS',
  'WAITING_CLIENT',
  'WAITING_GOVERNMENT',
];

const allowedTransitions: Record<
  BusinessProcessStatus,
  BusinessProcessStatus[]
> = {
  AWAITING_DOCUMENTS: [
    'DOCUMENTS_UNDER_REVIEW',
    'DOCUMENTS_PENDING',
    'WAITING_CLIENT',
    'CANCELED',
  ],
  DOCUMENTS_UNDER_REVIEW: [
    'AWAITING_DOCUMENTS',
    'READY_FOR_OPENING',
    'CANCELED',
  ],
  DOCUMENTS_PENDING: ['IN_PROGRESS', 'WAITING_CLIENT', 'CANCELED'],
  READY_FOR_OPENING: ['IN_OPENING', 'IN_PROGRESS', 'CANCELED'],
  IN_OPENING: ['WAITING_GOVERNMENT', 'COMPLETED', 'CANCELED'],
  IN_PROGRESS: [
    'DOCUMENTS_PENDING',
    'WAITING_CLIENT',
    'WAITING_GOVERNMENT',
    'COMPLETED',
    'CANCELED',
  ],
  WAITING_CLIENT: ['DOCUMENTS_PENDING', 'IN_PROGRESS', 'CANCELED'],
  WAITING_GOVERNMENT: ['IN_PROGRESS', 'COMPLETED', 'CANCELED'],
  COMPLETED: [],
  CANCELED: [],
};

export function isValidProcessTransition(
  from: BusinessProcessStatus,
  to: BusinessProcessStatus,
) {
  return from === to || allowedTransitions[from].includes(to);
}

const defaultChecklist = [
  ['documento_pessoal', 'Documento pessoal (RG ou CNH)', true, true],
  ['cpf', 'CPF, quando necessário', false, false],
  ['comprovante_endereco', 'Comprovante de endereço', true, true],
  ['estado_civil_profissao', 'Estado civil e profissão', true, false],
  ['dados_socios', 'Dados dos sócios', true, false],
  ['endereco_empresarial', 'Endereço empresarial', true, false],
  ['atividade_cnae', 'Atividade/CNAE pretendido', true, false],
  ['capital_social', 'Capital social', true, false],
  [
    'participacao_socios',
    'Percentual de participação de cada sócio',
    true,
    false,
  ],
] as const;

const companyOpeningProcessType = 'ABERTURA_DE_EMPRESA';

export function statusAfterDocumentCollection(processType: string) {
  return processType === companyOpeningProcessType
    ? ('READY_FOR_OPENING' as const)
    : ('IN_PROGRESS' as const);
}

export function isProcessPaymentReleased(process: {
  sale?: { paymentStatus: string } | null;
}) {
  return process.sale?.paymentStatus === 'PAID';
}

type SaleProcessInput = {
  id: string;
  leadId: string;
  serviceId: string;
};

@Injectable()
export class ProcessesService {
  list(user: AuthenticatedUser, query: Record<string, string | undefined>) {
    const status = activeStatuses
      .concat(['COMPLETED', 'CANCELED'])
      .includes(query.status as BusinessProcessStatus)
      ? (query.status as BusinessProcessStatus)
      : undefined;
    const stalledBefore = query.stalledBefore
      ? this.date(query.stalledBefore)
      : undefined;
    return createRepositories(getPrismaClient()).businessProcesses.list(
      { organizationId: user.organizationId },
      { status, responsibleId: query.responsibleId, stalledBefore },
    );
  }

  listUnassociatedDocuments(user: AuthenticatedUser) {
    return createRepositories(getPrismaClient()).leadDocuments.listUnassociated(
      { organizationId: user.organizationId },
    );
  }

  async details(user: AuthenticatedUser, id: string) {
    const process = await createRepositories(
      getPrismaClient(),
    ).businessProcesses.findById({ organizationId: user.organizationId }, id);
    if (!process) throw new NotFoundException('Process not found.');
    return process;
  }

  createForLead(
    user: AuthenticatedUser,
    leadId: string,
    input: {
      responsibleId?: string;
      deadlineAt?: string;
    },
  ) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const lead = await repositories.leads.findDetails(scope, leadId);
      if (!lead?.serviceId) {
        throw new BadRequestException('Lead and service are required.');
      }
      const paidSales = lead.sales.filter(
        (sale) => sale.paymentStatus === 'PAID',
      );
      if (!paidSales.length) {
        throw new ConflictException(
          'Process is locked until payment confirmation.',
        );
      }
      if (paidSales.length > 1) {
        throw new ConflictException(
          'Multiple paid sales require an explicit process association.',
        );
      }
      const paidSale = paidSales[0]!;
      await this.validateResponsible(repositories, scope, input.responsibleId);
      const process = await this.createForSale(
        repositories,
        user.organizationId,
        paidSale,
        input.responsibleId ?? lead.ownerId ?? undefined,
        user.id,
      );
      if (input.deadlineAt) {
        await repositories.businessProcesses.update(scope, process.id, {
          deadlineAt: this.date(input.deadlineAt),
        });
      }
      return process;
    });
  }

  async createForSale(
    repositories: Repositories,
    organizationId: string,
    sale: SaleProcessInput,
    responsibleId?: string,
    userId?: string,
  ) {
    const scope = { organizationId };
    const paidSale = await repositories.sales.findById(scope, sale.id);
    if (!paidSale || paidSale.paymentStatus !== 'PAID') {
      throw new ConflictException(
        'Process is locked until payment confirmation.',
      );
    }
    const existing = await repositories.businessProcesses.findBySale(
      scope,
      sale.id,
    );
    if (existing) {
      await this.requestNextWithRepositories(
        repositories,
        organizationId,
        existing.id,
        userId,
      );
      return existing;
    }
    const active = await repositories.businessProcesses.findActiveForLead(
      scope,
      sale.leadId,
    );
    let process;
    let action = 'PROCESS_CREATED_AFTER_PAYMENT';
    if (active) {
      if (active.saleId && active.saleId !== sale.id) {
        throw new ConflictException(
          'Lead already has an active process for another sale.',
        );
      }
      const linked = await repositories.businessProcesses.linkPaidSale(
        scope,
        active.id,
        sale.id,
      );
      if (!linked.count) {
        throw new ConflictException('Process was changed concurrently.');
      }
      process = { ...active, saleId: sale.id };
      action = 'PROCESS_LINKED_AFTER_PAYMENT';
    } else {
      process = await this.createWithChecklist(repositories, scope, {
        leadId: sale.leadId,
        saleId: sale.id,
        serviceId: sale.serviceId,
        responsibleId,
      });
    }
    await repositories.businessProcesses.recordHistory(scope, process.id, {
      userId,
      action,
      after: { leadId: sale.leadId, saleId: sale.id },
    });
    await repositories.auditLogs.record(scope, {
      userId,
      entityType: 'BusinessProcess',
      entityId: process.id,
      action,
      after: { leadId: sale.leadId, saleId: sale.id },
    });
    await this.requestNextWithRepositories(
      repositories,
      organizationId,
      process.id,
      userId,
    );
    return process;
  }

  update(
    user: AuthenticatedUser,
    id: string,
    input: {
      status?: BusinessProcessStatus;
      responsibleId?: string | null;
      deadlineAt?: string | null;
      notes?: string | null;
      corporateData?: Record<string, unknown> | null;
    },
  ) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const process = await repositories.businessProcesses.findById(scope, id);
      if (!process) throw new NotFoundException('Process not found.');
      this.assertPaymentReleased(process);
      if (
        process.type !== companyOpeningProcessType &&
        input.status &&
        ['READY_FOR_OPENING', 'IN_OPENING'].includes(input.status)
      ) {
        throw new BadRequestException(
          'Opening-only status is not available for this service.',
        );
      }
      if (
        input.status &&
        input.status !== process.status &&
        !isValidProcessTransition(process.status, input.status)
      ) {
        throw new ConflictException(
          `Invalid process transition: ${process.status} -> ${input.status}.`,
        );
      }
      if (
        input.status === 'COMPLETED' &&
        process.checklist.some(
          (item) =>
            item.isRequired &&
            !['APPROVED', 'NOT_APPLICABLE'].includes(item.status),
        )
      ) {
        throw new ConflictException(
          'Required checklist items must be approved before completion.',
        );
      }
      await this.validateResponsible(
        repositories,
        scope,
        input.responsibleId ?? undefined,
      );
      const before = {
        status: process.status,
        responsibleId: process.responsibleId,
        deadlineAt: process.deadlineAt?.toISOString() ?? null,
        notes: process.notes,
        corporateData: process.corporateData,
      };
      await repositories.businessProcesses.update(scope, id, {
        status: input.status,
        responsibleId: input.responsibleId,
        deadlineAt:
          input.deadlineAt === null
            ? null
            : input.deadlineAt
              ? this.date(input.deadlineAt)
              : undefined,
        notes:
          input.notes === undefined ? undefined : input.notes?.trim() || null,
        corporateData:
          input.corporateData === undefined
            ? undefined
            : input.corporateData === null
              ? Prisma.JsonNull
              : (input.corporateData as Prisma.InputJsonValue),
        completedAt:
          input.status === 'COMPLETED'
            ? new Date()
            : input.status
              ? null
              : undefined,
      });
      await repositories.businessProcesses.recordHistory(scope, id, {
        userId: user.id,
        action: 'PROCESS_UPDATED',
        before,
        after: {
          status: input.status,
          responsibleId: input.responsibleId,
          deadlineAt: input.deadlineAt,
          notes: input.notes,
          corporateData: input.corporateData,
        } as Prisma.InputJsonValue,
      });
      const executionStage =
        process.type === companyOpeningProcessType
          ? 'Em abertura'
          : 'Em andamento';
      const stageName =
        input.status === 'COMPLETED'
          ? 'Concluído'
          : input.status === 'IN_OPENING' ||
              input.status === 'IN_PROGRESS' ||
              input.status === 'WAITING_GOVERNMENT'
            ? executionStage
            : input.status === 'AWAITING_DOCUMENTS' ||
                input.status === 'DOCUMENTS_UNDER_REVIEW' ||
                input.status === 'DOCUMENTS_PENDING' ||
                input.status === 'WAITING_CLIENT'
              ? 'Documentos pendentes'
              : undefined;
      if (stageName) {
        await this.movePipelineStage(
          repositories,
          user.organizationId,
          process.leadId,
          stageName,
        );
      }
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'BusinessProcess',
        entityId: id,
        action: 'PROCESS_UPDATED',
        before,
        after: { ...input } as Prisma.InputJsonValue,
      });
      return { updated: true };
    });
  }

  requestNext(user: AuthenticatedUser, id: string) {
    return withTransaction((repositories) =>
      this.requestNextWithRepositories(
        repositories,
        user.organizationId,
        id,
        user.id,
      ),
    );
  }

  updateChecklistItem(
    user: AuthenticatedUser,
    processId: string,
    itemId: string,
    status?: 'NOT_APPLICABLE',
  ) {
    if (status !== 'NOT_APPLICABLE') {
      throw new BadRequestException('Invalid checklist item status.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const process = await repositories.businessProcesses.findById(
        scope,
        processId,
      );
      if (!process) throw new NotFoundException('Process not found.');
      this.assertPaymentReleased(process);
      const item = process.checklist.find(
        (candidate) => candidate.id === itemId,
      );
      if (!item) throw new NotFoundException('Checklist item not found.');
      if (item.isRequired) {
        throw new ConflictException('Required item cannot be skipped.');
      }
      await repositories.businessProcesses.updateItemStatus(
        scope,
        itemId,
        status,
      );
      await repositories.businessProcesses.recordHistory(scope, processId, {
        userId: user.id,
        action: 'CHECKLIST_ITEM_NOT_APPLICABLE',
        after: { checklistItemId: itemId },
      });
      for (const conversation of process.lead.conversations) {
        await repositories.followUps.cancelPendingForConversation(
          scope,
          conversation.id,
          'CHECKLIST_ITEM_NOT_APPLICABLE',
          followUpRules.documentPending.purpose,
        );
      }
      const next = await this.requestNextWithRepositories(
        repositories,
        user.organizationId,
        processId,
        user.id,
      );
      if (!next) {
        await this.finishDocumentCollection(
          repositories,
          scope,
          processId,
          process.leadId,
          process.type,
        );
      }
      return { updated: true };
    });
  }

  requestAgain(user: AuthenticatedUser, processId: string, itemId: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const process = await repositories.businessProcesses.findById(
        scope,
        processId,
      );
      if (!process) throw new NotFoundException('Process not found.');
      this.assertPaymentReleased(process);
      const item = process.checklist.find(
        (candidate) => candidate.id === itemId,
      );
      if (!item) throw new NotFoundException('Checklist item not found.');
      if (item.status !== 'REJECTED') {
        throw new ConflictException(
          'Only a rejected item can be requested again.',
        );
      }
      await repositories.businessProcesses.updateItemStatus(
        scope,
        item.id,
        'PENDING',
        { rejectionReason: null },
      );
      await repositories.businessProcesses.recordHistory(scope, processId, {
        userId: user.id,
        action: 'DOCUMENT_REQUESTED_AGAIN',
        after: { checklistItemId: item.id },
      });
      return this.requestNextWithRepositories(
        repositories,
        user.organizationId,
        processId,
        user.id,
      );
    });
  }

  async associateInboundMedia(
    repositories: Repositories,
    input: {
      organizationId: string;
      leadId: string;
      messageMediaId: string;
      mimeType: string;
    },
  ) {
    const scope = { organizationId: input.organizationId };
    const requested =
      await repositories.businessProcesses.findRequestedItemForLead(
        scope,
        input.leadId,
      );
    if (requested.length !== 1) {
      return this.registerUnassociatedDocument(
        repositories,
        input,
        'NO_SINGLE_REQUESTED_ITEM',
      );
    }
    const item = requested[0]!;
    const accepted = Array.isArray(item.acceptedMimeTypes)
      ? item.acceptedMimeTypes.filter(
          (value): value is string => typeof value === 'string',
        )
      : [];
    if (accepted.length && !accepted.includes(input.mimeType)) {
      return this.registerUnassociatedDocument(
        repositories,
        input,
        'MIME_TYPE_NOT_ACCEPTED',
      );
    }

    const document = await repositories.leadDocuments.create(scope, {
      leadId: input.leadId,
      messageMediaId: input.messageMediaId,
      requirementId: item.requirementId ?? undefined,
      processId: item.processId,
      checklistItemId: item.id,
      documentType: item.name,
      ocrStatus: item.ocrEnabled ? 'PENDING' : 'NOT_REQUESTED',
    });
    await repositories.businessProcesses.updateItemStatus(
      scope,
      item.id,
      'UNDER_REVIEW',
    );
    await repositories.businessProcesses.update(scope, item.processId, {
      status: 'DOCUMENTS_UNDER_REVIEW',
    });
    await repositories.businessProcesses.touch(scope, item.processId);
    await repositories.businessProcesses.recordHistory(scope, item.processId, {
      action: 'DOCUMENT_RECEIVED',
      after: {
        documentId: document.id,
        checklistItemId: item.id,
        documentType: item.name,
      },
    });
    const process = await repositories.businessProcesses.findById(
      scope,
      item.processId,
    );
    const organization = await repositories.organizations.findById(
      input.organizationId,
    );
    const conversation = process?.lead.conversations.find(
      (candidate) => candidate.status !== 'CLOSED',
    );
    if (conversation && organization?.postClosingFollowUpsEnabled) {
      await repositories.followUps.schedule(scope, {
        leadId: input.leadId,
        conversationId: conversation.id,
        assignedUserId: process?.responsibleId ?? undefined,
        purpose: followUpRules.processAnalysisStalled.purpose,
        deduplicationKey: `process:${item.processId}:document:${document.id}:analysis`,
        scheduledAt: scheduleAfter(
          configuredFollowUpDelay(
            organization.postClosingFollowUpSettings,
            followUpRules.processAnalysisStalled.purpose,
            followUpRules.processAnalysisStalled.delayMinutes,
          ),
        ),
        content: followUpRules.processAnalysisStalled.content,
      });
    }
    if (item.ocrEnabled) {
      await repositories.outbox.enqueue(scope, {
        type: 'OCR_PROCESS',
        payload: {
          organizationId: input.organizationId,
          documentId: document.id,
        },
      });
    }
    return { ...document, associated: true as const };
  }

  private async registerUnassociatedDocument(
    repositories: Repositories,
    input: {
      organizationId: string;
      leadId: string;
      messageMediaId: string;
      mimeType: string;
    },
    reason: string,
  ) {
    const scope = { organizationId: input.organizationId };
    const activeProcess =
      await repositories.businessProcesses.findActiveForLead(
        scope,
        input.leadId,
      );
    const process = activeProcess
      ? await repositories.businessProcesses.findById(scope, activeProcess.id)
      : null;
    const releasedProcess =
      process?.sale?.paymentStatus === 'PAID' ? process : null;
    const document = await repositories.leadDocuments.create(scope, {
      leadId: input.leadId,
      messageMediaId: input.messageMediaId,
      processId: releasedProcess?.id,
      documentType: 'Documento não associado',
      reviewNotes: reason,
      ocrStatus: 'NOT_REQUESTED',
    });
    if (releasedProcess) {
      await repositories.businessProcesses.recordHistory(
        scope,
        releasedProcess.id,
        {
          action: 'UNASSOCIATED_DOCUMENT_RECEIVED',
          after: {
            documentId: document.id,
            mimeType: input.mimeType,
            reason,
          },
        },
      );
    }
    return { ...document, associated: false as const };
  }

  reviewOcr(
    user: AuthenticatedUser,
    documentId: string,
    input: {
      status?: 'VALIDATED' | 'REJECTED';
      correctedData?: Record<string, unknown>;
      reviewNotes?: string;
    },
  ) {
    if (!input.status || !['VALIDATED', 'REJECTED'].includes(input.status)) {
      throw new BadRequestException('Invalid document review status.');
    }
    if (input.status === 'REJECTED' && !input.reviewNotes?.trim()) {
      throw new BadRequestException('Review notes are required when rejected.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const document = await repositories.leadDocuments.findById(
        scope,
        documentId,
      );
      if (!document?.processId || !document.checklistItemId) {
        throw new NotFoundException('Process document not found.');
      }
      const currentProcess = await repositories.businessProcesses.findById(
        scope,
        document.processId,
      );
      if (!currentProcess) throw new NotFoundException('Process not found.');
      this.assertPaymentReleased(currentProcess);
      for (const conversation of currentProcess?.lead.conversations ?? []) {
        await repositories.followUps.cancelPendingForConversation(
          scope,
          conversation.id,
          'DOCUMENT_REVIEWED',
          followUpRules.processAnalysisStalled.purpose,
        );
      }
      if (document.status !== 'RECEIVED') {
        throw new ConflictException('Document was already reviewed.');
      }
      if (!['COMPLETED', 'NOT_REQUESTED'].includes(document.ocrStatus)) {
        throw new ConflictException('OCR extraction is not ready for review.');
      }
      if (input.correctedData && document.ocrStatus === 'COMPLETED') {
        await repositories.leadDocuments.updateExtractedData(
          scope,
          documentId,
          input.correctedData as Prisma.InputJsonValue,
        );
      }
      await repositories.leadDocuments.review(
        scope,
        documentId,
        input.status!,
        {
          notes: input.reviewNotes?.trim(),
          reviewedByUserId: user.id,
        },
      );
      await repositories.businessProcesses.updateItemStatus(
        scope,
        document.checklistItemId,
        input.status === 'VALIDATED' ? 'APPROVED' : 'REJECTED',
        {
          responsibleId: user.id,
          notes: input.reviewNotes?.trim(),
          rejectionReason:
            input.status === 'REJECTED' ? input.reviewNotes?.trim() : null,
        },
      );
      await repositories.businessProcesses.touch(scope, document.processId);
      await repositories.businessProcesses.recordHistory(
        scope,
        document.processId,
        {
          userId: user.id,
          action:
            input.status === 'VALIDATED'
              ? 'DOCUMENT_APPROVED'
              : 'DOCUMENT_REJECTED',
          after: {
            documentId,
            correctedData: input.correctedData,
            reviewNotes: input.reviewNotes,
          } as Prisma.InputJsonValue,
        },
      );
      if (input.status === 'VALIDATED') {
        const next = await this.requestNextWithRepositories(
          repositories,
          user.organizationId,
          document.processId,
          user.id,
        );
        if (!next) {
          await this.finishDocumentCollection(
            repositories,
            scope,
            document.processId,
            document.leadId,
            currentProcess?.type ?? 'GENERAL',
          );
        }
      }
      if (input.status === 'REJECTED') {
        await repositories.businessProcesses.update(scope, document.processId, {
          status: 'DOCUMENTS_PENDING',
        });
        const conversation = currentProcess?.lead.conversations.find(
          (candidate) => candidate.status !== 'CLOSED',
        );
        const organization = await repositories.organizations.findById(
          user.organizationId,
        );
        if (conversation && organization?.postClosingFollowUpsEnabled) {
          await repositories.followUps.schedule(scope, {
            leadId: document.leadId,
            conversationId: conversation.id,
            assignedUserId: currentProcess?.responsibleId ?? undefined,
            purpose: followUpRules.documentRejected.purpose,
            deduplicationKey: `process:${document.processId}:document:${document.id}:rejected`,
            scheduledAt: scheduleAfter(
              configuredFollowUpDelay(
                organization.postClosingFollowUpSettings,
                followUpRules.documentRejected.purpose,
                followUpRules.documentRejected.delayMinutes,
              ),
            ),
            content: followUpRules.documentRejected.content(
              document.documentType,
            ),
          });
        }
      }
      return { updated: true };
    });
  }

  retryOcr(user: AuthenticatedUser, documentId: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const document = await repositories.leadDocuments.findById(
        scope,
        documentId,
      );
      if (!document?.processId || !document.checklistItem?.ocrEnabled) {
        throw new NotFoundException('OCR process document not found.');
      }
      const process = await repositories.businessProcesses.findById(
        scope,
        document.processId,
      );
      if (!process) throw new NotFoundException('Process not found.');
      this.assertPaymentReleased(process);
      if (document.status !== 'RECEIVED' || document.ocrStatus !== 'FAILED') {
        throw new ConflictException(
          'Only a failed, unreviewed OCR document can be reprocessed.',
        );
      }
      if (
        !document.messageMedia ||
        document.messageMedia.status !== 'AVAILABLE' ||
        !document.messageMedia.storageKey
      ) {
        throw new ConflictException('OCR document media is not available.');
      }
      const failedJob = await repositories.outbox.findDeadLetterOcrForDocument(
        scope,
        documentId,
      );
      const reset = await repositories.leadDocuments.retryFailedOcr(
        scope,
        documentId,
      );
      if (!reset.count) {
        throw new ConflictException('OCR document was changed concurrently.');
      }
      if (failedJob) {
        const requeued = await repositories.outbox.requeue(scope, failedJob.id);
        if (!requeued.count) {
          throw new ConflictException('OCR job was changed concurrently.');
        }
      } else {
        await repositories.outbox.enqueue(scope, {
          type: 'OCR_PROCESS',
          payload: { organizationId: user.organizationId, documentId },
        });
      }
      await repositories.businessProcesses.recordHistory(
        scope,
        document.processId,
        {
          userId: user.id,
          action: 'OCR_REQUEUED',
          after: { documentId, previousJobId: failedJob?.id },
        },
      );
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'LeadDocument',
        entityId: documentId,
        action: 'OCR_REQUEUED',
        before: { ocrStatus: 'FAILED' },
        after: { ocrStatus: 'PENDING', previousJobId: failedJob?.id },
      });
      return { requeued: true };
    });
  }

  private async createWithChecklist(
    repositories: Repositories,
    scope: { organizationId: string },
    data: {
      leadId: string;
      saleId?: string;
      serviceId: string;
      responsibleId?: string;
      deadlineAt?: Date;
    },
  ) {
    const service = await repositories.services.findById(scope, data.serviceId);
    if (!service) throw new NotFoundException('Service not found.');
    const isCompanyOpening = service.processType === companyOpeningProcessType;
    const configured =
      await repositories.serviceDocumentRequirements.listActiveForService(
        scope,
        data.serviceId,
      );
    const requirements = configured.length
      ? configured
      : isCompanyOpening
        ? defaultChecklist.map(
            ([code, name, isRequired, ocrEnabled], position) => ({
              code,
              name,
              description: null,
              isRequired,
              ocrEnabled,
              acceptedMimeTypes: [
                'image/jpeg',
                'image/png',
                'application/pdf',
              ] as Prisma.JsonValue,
              position: position + 1,
            }),
          )
        : [];
    const status = requirements.length ? 'AWAITING_DOCUMENTS' : 'IN_PROGRESS';
    const process = await repositories.businessProcesses.createWithChecklist(
      scope,
      {
        ...data,
        type: service.processType,
        status,
        requirements,
      },
    );
    await repositories.leads.recordHistory(scope, data.leadId, {
      action: 'BUSINESS_PROCESS_CREATED',
      after: { processId: process.id, saleId: data.saleId },
    });
    await this.movePipelineStage(
      repositories,
      scope.organizationId,
      data.leadId,
      requirements.length ? 'Documentos pendentes' : 'Em andamento',
    );
    return process;
  }

  private async requestNextWithRepositories(
    repositories: Repositories,
    organizationId: string,
    processId: string,
    userId?: string,
  ) {
    const scope = { organizationId };
    const process = await repositories.businessProcesses.findById(
      scope,
      processId,
    );
    if (!process) throw new NotFoundException('Process not found.');
    this.assertPaymentReleased(process);
    if (!activeStatuses.includes(process.status)) {
      throw new ConflictException('Closed process cannot request documents.');
    }
    const alreadyRequested = process.checklist.find(
      (item) => item.status === 'REQUESTED',
    );
    if (alreadyRequested) return alreadyRequested;
    const item = await repositories.businessProcesses.findNextPendingItem(
      scope,
      processId,
    );
    if (!item) return null;
    const conversation = process.lead.conversations.find(
      (candidate) =>
        candidate.status !== 'CLOSED' && candidate.whatsappInstance,
    );
    if (!conversation?.whatsappInstance) {
      await repositories.businessProcesses.recordHistory(scope, processId, {
        userId,
        action: 'DOCUMENT_REQUEST_DEFERRED',
        after: { reason: 'ACTIVE_WHATSAPP_CONVERSATION_REQUIRED' },
      });
      return null;
    }
    const organization =
      await repositories.organizations.findById(organizationId);
    const dueAt = scheduleAfter(
      configuredFollowUpDelay(
        organization?.postClosingFollowUpSettings,
        followUpRules.documentPending.purpose,
        followUpRules.documentPending.delayMinutes,
      ),
    );
    const requested = await repositories.businessProcesses.requestItem(
      scope,
      item.id,
      dueAt,
    );
    if (!requested.count) return item;
    const isFirstRequest = process.checklist.every((candidate) =>
      ['PENDING', 'REQUESTED'].includes(candidate.status),
    );
    const isCompanyOpening = process.type === companyOpeningProcessType;
    const text = isFirstRequest
      ? `Seu processo de ${isCompanyOpening ? 'abertura' : process.service.name} foi iniciado. Vamos organizar os documentos necessários. Envie, por favor: ${item.name}. Envie somente este item nesta etapa.`
      : `Para continuar o serviço de ${isCompanyOpening ? 'abertura da empresa' : process.service.name}, envie agora: ${item.name}. Envie somente este item nesta etapa.`;
    const message = await repositories.messages.create(scope, {
      conversationId: conversation.id,
      whatsappInstanceId: conversation.whatsappInstance.id,
      clientMessageId: randomUUID(),
      direction: 'OUTBOUND',
      type: 'TEXT',
      status: 'QUEUED',
      content: text,
    });
    await repositories.outbox.enqueue(scope, {
      type: 'WHATSAPP_SEND',
      conversationId: conversation.id,
      messageId: message.id,
      payload: {
        organizationId,
        messageId: message.id,
        clientMessageId: message.clientMessageId,
        recipientPhone: process.lead.contact.phone,
        content: { kind: 'text', text },
        provider: conversation.whatsappInstance.provider,
        externalInstanceId: conversation.whatsappInstance.externalInstanceId,
      },
    });
    if (organization?.postClosingFollowUpsEnabled) {
      await repositories.followUps.schedule(scope, {
        leadId: process.leadId,
        conversationId: conversation.id,
        assignedUserId: process.responsibleId ?? undefined,
        purpose: followUpRules.documentPending.purpose,
        deduplicationKey: `process:${processId}:item:${item.id}:pending`,
        scheduledAt: dueAt,
        content: followUpRules.documentPending.content(item.name),
      });
    }
    await repositories.businessProcesses.update(scope, processId, {
      status: 'AWAITING_DOCUMENTS',
    });
    await repositories.businessProcesses.recordHistory(scope, processId, {
      userId,
      action: 'DOCUMENT_REQUESTED',
      after: { checklistItemId: item.id, dueAt: dueAt.toISOString() },
    });
    return item;
  }

  private async validateResponsible(
    repositories: Repositories,
    scope: { organizationId: string },
    responsibleId?: string,
  ) {
    if (
      responsibleId &&
      !(await repositories.users.findActiveById(scope, responsibleId))
    ) {
      throw new BadRequestException('Responsible user must be active.');
    }
  }

  private assertPaymentReleased(process: {
    id?: string;
    saleId?: string | null;
    sale?: { paymentStatus: string } | null;
  }) {
    if (!isProcessPaymentReleased(process)) {
      logger.info('process.action.blocked', {
        processId: process.id,
        saleId: process.saleId,
        paymentStatus: process.sale?.paymentStatus ?? 'MISSING',
        reason: 'PAYMENT_NOT_CONFIRMED',
      });
      throw new ConflictException(
        'Process is locked until payment confirmation.',
      );
    }
  }

  private async notifyReadyWithoutResponsible(
    repositories: Repositories,
    scope: { organizationId: string },
    processId: string,
  ) {
    const process = await repositories.businessProcesses.findById(
      scope,
      processId,
    );
    if (!process || process.responsibleId) return;
    const recipients =
      await repositories.users.listNotificationRecipients(scope);
    if (!recipients.length) return;
    await repositories.notifications.createMany(scope, {
      userIds: recipients.map((recipient) => recipient.id),
      type: followUpRules.readyWithoutResponsible.purpose,
      entityType: 'BusinessProcess',
      entityId: processId,
      title:
        process.type === companyOpeningProcessType
          ? 'Processo pronto para abertura sem responsável.'
          : 'Processo pronto para execução sem responsável.',
    });
    await repositories.businessProcesses.recordHistory(scope, processId, {
      action: 'READY_WITHOUT_RESPONSIBLE_NOTIFIED',
    });
  }

  private async finishDocumentCollection(
    repositories: Repositories,
    scope: { organizationId: string },
    processId: string,
    leadId: string,
    processType: string,
  ) {
    const status = statusAfterDocumentCollection(processType);
    await repositories.businessProcesses.update(scope, processId, { status });
    await this.movePipelineStage(
      repositories,
      scope.organizationId,
      leadId,
      status === 'READY_FOR_OPENING' ? 'Em abertura' : 'Em andamento',
    );
    await this.notifyReadyWithoutResponsible(repositories, scope, processId);
  }

  private async movePipelineStage(
    repositories: Repositories,
    organizationId: string,
    leadId: string,
    stageName: string,
  ) {
    const scope = { organizationId };
    const [lead, target] = await Promise.all([
      repositories.leads.findById(scope, leadId),
      repositories.pipelines.findStageByName(scope, stageName),
    ]);
    if (!lead || !target || lead.pipelineStageId === target.id) return;
    await repositories.leads.update(scope, leadId, {
      pipelineStageId: target.id,
    });
    await repositories.leads.recordHistory(scope, leadId, {
      action: 'PIPELINE_STAGE_CHANGED_AUTOMATICALLY',
      before: { pipelineStageId: lead.pipelineStageId },
      after: { pipelineStageId: target.id, stageName },
    });
  }

  private date(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date.');
    }
    return date;
  }
}
