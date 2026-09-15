import { randomUUID } from 'node:crypto';

import { decryptSecret } from '@pacec/config/secret-crypto';
import {
  evaluateMetaOutboundPolicy,
  evaluateWhatsAppOutboundPolicy,
  isInsideWhatsAppServiceWindow,
  qualityCircuitReason,
  WHATSAPP_QUALITY_POLICY,
  type WhatsAppOutboundPolicyPurpose,
} from '@pacec/contracts';
import {
  createRepositories,
  getPrismaClient,
  type Prisma,
  withTransaction,
} from '@pacec/database';
import type { DiscordNotifier } from '@pacec/logger';
import { logger } from '@pacec/logger';
import {
  isUazapiError,
  MetaCloudError,
  MetaCloudWhatsAppProvider,
  UazapiHttpClient,
  UazapiWhatsAppProvider,
} from '@pacec/whatsapp';
import { z } from 'zod';

import type { WorkerEnvironment } from './config/env.js';
import { DocumentReader, DocumentReaderError } from './document-reader.js';
import {
  MockOcrProvider,
  OcrProviderError,
  PaddleOcrProvider,
} from './ocr.provider.js';

const ocrPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  documentId: z.string().uuid(),
});

const outboundMessageBaseSchema = z.object({
  organizationId: z.string().uuid(),
  messageId: z.string().uuid(),
  clientMessageId: z.string().min(1),
  recipientPhone: z.string().min(8).max(20),
  provider: z.string(),
  externalInstanceId: z.string().min(1),
  policyPurpose: z
    .enum(['CUSTOMER_SERVICE', 'OPT_OUT_CONFIRMATION'])
    .optional(),
});

const outboundContentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('template'),
    name: z.string().regex(/^[a-z0-9_]+$/),
    language: z.string().min(2),
    components: z.array(z.unknown()).optional(),
  }),
  z.object({
    kind: z.literal('text'),
    text: z.string().min(1).max(4_096),
  }),
  z.object({
    kind: z.literal('choice'),
    body: z.string().min(1).max(4_096),
    options: z
      .array(
        z.object({
          id: z.string().min(1).max(200),
          title: z.string().min(1).max(100),
          description: z.string().min(1).max(200).optional(),
        }),
      )
      .min(1)
      .max(10),
    presentation: z.enum(['auto', 'button', 'list']).optional(),
    footer: z.string().min(1).max(200).optional(),
    listButton: z.string().min(1).max(50).optional(),
  }),
]);

const outboundMessagePayloadSchema = outboundMessageBaseSchema.extend({
  content: outboundContentSchema,
  fallbackTemplate: z
    .object({
      name: z.string().regex(/^[a-z0-9_]+$/),
      language: z.string().min(2),
      components: z.array(z.unknown()).optional(),
    })
    .optional(),
});

const legacySendTextPayloadSchema = outboundMessageBaseSchema.extend({
  text: z.string().min(1).max(4_096),
});

type OutboundMessagePayload = z.infer<typeof outboundMessagePayloadSchema>;

class DeliveryError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly code: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export class OutboxProcessor {
  private running = false;

  constructor(
    private readonly environment: WorkerEnvironment,
    private readonly workerId = `worker-${randomUUID()}`,
    private readonly notifier?: DiscordNotifier,
  ) {}

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const item = await withTransaction((repositories) =>
          repositories.outbox.claimNext(this.workerId),
        );
        if (!item) return;
        await this.process(item);
      }
    } finally {
      this.running = false;
    }
  }

  private async process(item: {
    id: string;
    organizationId: string;
    messageId: string | null;
    type: string;
    payload: unknown;
    attempts: number;
    maxAttempts: number;
  }) {
    const repositories = createRepositories(getPrismaClient());
    const startedAt = Date.now();
    let qualityInstanceId: string | null = null;
    let qualityProbe = false;
    try {
      if (item.type === 'OCR_PROCESS') {
        await this.processOcr(item);
        return;
      }
      if (item.type === 'DOMAIN_EVENT') {
        const payload = z
          .object({
            eventName: z.string().min(1).max(100),
            aggregateType: z.string().min(1).max(100),
            aggregateId: z.string().uuid(),
            organizationId: z.string().uuid(),
          })
          .passthrough()
          .parse(item.payload);
        await repositories.outbox.markCompleted(item.id);
        logger.info('domain.event.published', {
          organizationId: item.organizationId,
          event: payload.eventName,
          aggregateType: payload.aggregateType,
          aggregateId: payload.aggregateId,
        });
        return;
      }
      if (!['WHATSAPP_SEND', 'WHATSAPP_SEND_TEXT'].includes(item.type)) {
        throw new DeliveryError(
          'Unsupported outbox type.',
          false,
          'UNSUPPORTED',
        );
      }
      if (item.messageId) {
        const followUp = await repositories.followUps.findByMessageId(
          { organizationId: item.organizationId },
          item.messageId,
        );
        if (followUp?.status === 'CANCELED') {
          await repositories.outbox.markCanceled(item.id);
          logger.info('outbox.message.canceled', {
            organizationId: item.organizationId,
            messageId: item.messageId,
            reason: 'FOLLOW_UP_CANCELED',
          });
          return;
        }
      }
      const payload = this.parseOutboundPayload(item.type, item.payload);
      if (
        payload.organizationId !== item.organizationId ||
        payload.messageId !== item.messageId
      )
        throw new DeliveryError(
          'Outbound scope mismatch.',
          false,
          'WHATSAPP_SCOPE_MISMATCH',
        );
      if (
        this.environment.WHATSAPP_PROVIDER !== 'mock' &&
        payload.provider !== 'META_CLOUD'
      ) {
        const permit = await this.assertUazapiOutboundPolicy(
          item.organizationId,
          payload,
        );
        qualityInstanceId = permit.instanceId;
        qualityProbe = permit.probe;
      }
      const sent = await this.sendMessage(payload);
      await withTransaction(async (transactionRepositories) => {
        await transactionRepositories.outbox.markCompleted(item.id);
        if (item.messageId) {
          await transactionRepositories.messages.markSent(
            { organizationId: item.organizationId },
            item.messageId,
            sent.providerMessageId,
            sent.acceptedAt,
          );
          await transactionRepositories.followUps.completeDeliveryForMessage(
            { organizationId: item.organizationId },
            item.messageId,
          );
        }
      });
      if (qualityInstanceId) {
        await repositories.whatsappInstances.recordQualitySuccess(
          { organizationId: item.organizationId },
          qualityInstanceId,
          new Date(),
        );
      }
      logger.info('outbox.message.sent', {
        organizationId: item.organizationId,
        messageId: item.messageId,
        provider: this.environment.WHATSAPP_PROVIDER,
        attempts: item.attempts,
      });
    } catch (error) {
      const normalizedFailure = this.normalizeError(error);
      const failure =
        qualityProbe && normalizedFailure.retryable
          ? new DeliveryError(
              normalizedFailure.message,
              false,
              normalizedFailure.code,
            )
          : normalizedFailure;
      await repositories.outbox.markAttemptFailed(
        item.id,
        item.attempts,
        item.maxAttempts,
        failure.message,
        failure.retryable,
        item.type === 'OCR_PROCESS' ? 30_000 : undefined,
        failure.retryAfterMs,
      );
      const terminal = !failure.retryable || item.attempts >= item.maxAttempts;
      const scope = { organizationId: item.organizationId };
      let ocrDocumentId: string | undefined;
      if (item.type === 'OCR_PROCESS') {
        const payload = ocrPayloadSchema.safeParse(item.payload);
        if (payload.success) {
          ocrDocumentId = payload.data.documentId;
          if (terminal) {
            const document = await repositories.leadDocuments.findById(
              scope,
              payload.data.documentId,
            );
            await repositories.leadDocuments.failOcr(
              scope,
              payload.data.documentId,
              this.environment.OCR_PROVIDER,
            );
            if (document?.processId) {
              await repositories.businessProcesses.recordHistory(
                scope,
                document.processId,
                {
                  action: 'OCR_FAILED',
                  after: {
                    documentId: document.id,
                    provider: this.environment.OCR_PROVIDER,
                    errorCode: failure.code,
                    attempts: item.attempts,
                  },
                },
              );
            }
          } else {
            await repositories.leadDocuments.resetOcrPending(
              scope,
              payload.data.documentId,
            );
          }
        }
      }
      if (terminal && item.messageId) {
        await repositories.messages.markFailed(
          { organizationId: item.organizationId },
          item.messageId,
          failure.code,
        );
        await repositories.followUps.markDeliveryFailedForMessage(
          { organizationId: item.organizationId },
          item.messageId,
          failure.message,
        );
      }
      if (
        terminal &&
        qualityInstanceId &&
        this.isQualityDeliveryFailure(failure.code)
      ) {
        await this.recordQualityFailure(
          item.organizationId,
          qualityInstanceId,
          failure.code,
        );
      }
      if (item.type === 'OCR_PROCESS') {
        logger.error('ocr.document.failed', {
          organizationId: item.organizationId,
          documentId: ocrDocumentId,
          provider: this.environment.OCR_PROVIDER,
          attempts: item.attempts,
          maxAttempts: item.maxAttempts,
          retryable: failure.retryable,
          terminal,
          errorCode: failure.code,
          durationMs: Date.now() - startedAt,
          nextRetryDelayMs: terminal
            ? null
            : Math.min(60 * 60_000, 30_000 * 2 ** item.attempts),
        });
      } else {
        logger.error('outbox.message.failed', {
          organizationId: item.organizationId,
          messageId: item.messageId,
          provider: this.environment.WHATSAPP_PROVIDER,
          attempts: item.attempts,
          retryable: failure.retryable,
          errorCode: failure.code,
          durationMs: Date.now() - startedAt,
        });
      }
      if (terminal) {
        await this.alertTerminalFailure(
          item.organizationId,
          item.type,
          failure.code,
        );
      }
    }
  }

  private async processOcr(item: {
    id: string;
    organizationId: string;
    payload: unknown;
    attempts: number;
    maxAttempts: number;
  }) {
    const payload = ocrPayloadSchema.parse(item.payload);
    if (payload.organizationId !== item.organizationId) {
      throw new DeliveryError(
        'OCR payload organization mismatch.',
        false,
        'OCR_SCOPE_MISMATCH',
      );
    }
    if (this.environment.OCR_PROVIDER === 'disabled') {
      throw new DeliveryError(
        'OCR provider is disabled.',
        false,
        'OCR_PROVIDER_DISABLED',
      );
    }
    const scope = { organizationId: item.organizationId };
    const repositories = createRepositories(getPrismaClient());
    const document = await repositories.leadDocuments.findById(
      scope,
      payload.documentId,
    );
    if (!document) {
      throw new DeliveryError(
        'OCR document not found.',
        false,
        'OCR_NOT_FOUND',
      );
    }
    if (!document.processId) {
      throw new DeliveryError(
        'OCR document is not linked to a business process.',
        false,
        'OCR_PROCESS_REQUIRED',
      );
    }
    if (
      !document.messageMedia ||
      document.messageMedia.status !== 'AVAILABLE' ||
      !document.messageMedia.storageKey
    ) {
      throw new DeliveryError(
        'OCR media is not stored yet.',
        true,
        'OCR_MEDIA_NOT_READY',
      );
    }
    const processId = document.processId;
    if (document.ocrStatus === 'COMPLETED') {
      await repositories.outbox.markCompleted(item.id);
      return;
    }
    if (!['PENDING', 'PROCESSING'].includes(document.ocrStatus)) {
      throw new DeliveryError(
        'Document is not eligible for OCR.',
        false,
        'OCR_NOT_ELIGIBLE',
      );
    }
    if (document.ocrStatus === 'PENDING') {
      const claimed = await repositories.leadDocuments.markOcrProcessing(
        scope,
        document.id,
      );
      if (!claimed.count) {
        throw new DeliveryError('OCR document is busy.', true, 'OCR_BUSY');
      }
    }
    const provider = this.ocrProvider();
    const content =
      this.environment.OCR_PROVIDER === 'paddleocr'
        ? await new DocumentReader(this.environment).read(
            document.messageMedia.storageKey,
          )
        : undefined;
    const startedAt = Date.now();
    logger.info('ocr.document.processing', {
      organizationId: item.organizationId,
      documentId: document.id,
      provider: this.environment.OCR_PROVIDER,
      mimeType: document.messageMedia.mimeType,
      sizeBytes: document.messageMedia.sizeBytes,
      attempts: item.attempts,
      maxAttempts: item.maxAttempts,
      timeoutMs: this.environment.PADDLEOCR_TIMEOUT_MS,
    });
    const extracted = await provider.process({
      organizationId: item.organizationId,
      documentId: document.id,
      documentType: document.documentType,
      mimeType: document.messageMedia?.mimeType ?? 'application/octet-stream',
      storageKey: document.messageMedia?.storageKey ?? undefined,
      sourceUrl: document.messageMedia?.url ?? undefined,
      content,
      originalFileName: document.messageMedia?.fileName ?? undefined,
    });
    await withTransaction(async (transactionRepositories) => {
      const updated = await transactionRepositories.leadDocuments.completeOcr(
        scope,
        document.id,
        {
          provider: extracted.provider,
          text: extracted.text,
          fields: extracted.fields as Prisma.InputJsonValue,
          confidence: extracted.confidence,
        },
      );
      if (!updated.count) {
        throw new DeliveryError(
          'OCR state changed concurrently.',
          true,
          'OCR_CONFLICT',
        );
      }
      await transactionRepositories.businessProcesses.recordHistory(
        scope,
        processId,
        {
          action: 'OCR_EXTRACTED',
          after: {
            documentId: document.id,
            provider: extracted.provider,
            confidence: extracted.confidence,
          },
        },
      );
      await transactionRepositories.outbox.markCompleted(item.id);
    });
    logger.info('ocr.document.extracted', {
      organizationId: item.organizationId,
      documentId: document.id,
      provider: extracted.provider,
      attempts: item.attempts,
      durationMs: Date.now() - startedAt,
      confidence: extracted.confidence,
      pages:
        typeof extracted.fields.pages === 'number'
          ? extracted.fields.pages
          : undefined,
      textLength: extracted.text?.length ?? 0,
    });
  }

  private async alertTerminalFailure(
    organizationId: string,
    jobType: string,
    errorCode: string,
  ) {
    try {
      await this.notifier?.alert('worker.job.terminal_failure', {
        organizationId,
        jobType,
        errorCode,
      });
    } catch {
      logger.error('worker.alert.failed', {
        organizationId,
        jobType,
        errorCode,
      });
    }
  }

  private parseOutboundPayload(
    type: string,
    payload: unknown,
  ): OutboundMessagePayload {
    if (type === 'WHATSAPP_SEND_TEXT') {
      const legacy = legacySendTextPayloadSchema.parse(payload);
      return {
        organizationId: legacy.organizationId,
        messageId: legacy.messageId,
        clientMessageId: legacy.clientMessageId,
        recipientPhone: legacy.recipientPhone,
        provider: legacy.provider,
        externalInstanceId: legacy.externalInstanceId,
        policyPurpose: legacy.policyPurpose,
        content: { kind: 'text', text: legacy.text },
      };
    }
    return outboundMessagePayloadSchema.parse(payload);
  }

  private async assertUazapiOutboundPolicy(
    organizationId: string,
    payload: OutboundMessagePayload,
  ) {
    const scope = { organizationId };
    const repositories = createRepositories(getPrismaClient());
    const context = await repositories.messages.findOutboundPolicyContext(
      scope,
      payload.messageId,
    );
    if (
      !context?.whatsappInstance ||
      context.whatsappInstance.provider !== 'UAZAPI' ||
      context.whatsappInstance.provider !== payload.provider ||
      context.conversation.contact.phone !== payload.recipientPhone ||
      context.whatsappInstance.externalInstanceId !== payload.externalInstanceId
    ) {
      throw new DeliveryError(
        'Outbound WhatsApp policy context is unavailable.',
        false,
        'WHATSAPP_POLICY_CONTEXT_INVALID',
      );
    }
    const now = new Date();
    const instance = context.whatsappInstance;
    const retryAt = instance.qualityCircuitOpenedAt
      ? new Date(
          instance.qualityCircuitOpenedAt.getTime() +
            WHATSAPP_QUALITY_POLICY.cooldownMinutes * 60_000,
        )
      : null;
    const latestConsent = context.conversation.contact.whatsappConsents[0];
    const policy = evaluateWhatsAppOutboundPolicy({
      circuitState: instance.qualityCircuitState,
      circuitProbeAvailable:
        ['OPEN', 'HALF_OPEN'].includes(instance.qualityCircuitState) &&
        Boolean(retryAt && retryAt <= now),
      hasActiveConsent:
        latestConsent?.action === 'GRANTED' && latestConsent.occurredAt <= now,
      optedOut: Boolean(context.conversation.contact.optedOutAt),
      lastInboundAt: context.conversation.messages[0]?.createdAt,
      purpose:
        (payload.policyPurpose as WhatsAppOutboundPolicyPurpose | undefined) ??
        'CUSTOMER_SERVICE',
      now,
    });
    if (!policy.allowed) {
      throw new DeliveryError(
        `WhatsApp outbound blocked by policy: ${policy.code}.`,
        false,
        policy.code,
      );
    }
    const permit =
      await repositories.whatsappInstances.acquireQualityCircuitPermit(
        scope,
        instance.id,
        now,
        WHATSAPP_QUALITY_POLICY.cooldownMinutes,
      );
    if (!permit.allowed) {
      const code =
        permit.reason === 'PROBE_BUSY'
          ? 'WHATSAPP_CIRCUIT_PROBE_BUSY'
          : 'WHATSAPP_CIRCUIT_OPEN';
      throw new DeliveryError(
        `WhatsApp outbound blocked by policy: ${code}.`,
        false,
        code,
      );
    }
    return { instanceId: instance.id, probe: permit.probe };
  }

  private isQualityDeliveryFailure(code: string) {
    return (
      code.startsWith('UAZAPI_') ||
      [
        'NETWORK_ERROR',
        'WHATSAPP_INSTANCE_UNAVAILABLE',
        'WHATSAPP_CREDENTIALS_INVALID',
        'WHATSAPP_CREDENTIALS_UNAVAILABLE',
      ].includes(code)
    );
  }

  private async recordQualityFailure(
    organizationId: string,
    instanceId: string,
    failureCode: string,
  ) {
    const repositories = createRepositories(getPrismaClient());
    const scope = { organizationId };
    const now = new Date();
    await repositories.whatsappInstances.recordQualityFailure(
      scope,
      instanceId,
      now,
    );
    const snapshot = await repositories.whatsappInstances.qualitySnapshot(
      scope,
      instanceId,
      WHATSAPP_QUALITY_POLICY.lookbackHours,
      now,
    );
    if (!snapshot) return;
    const reason = [
      'UAZAPI_UNAUTHORIZED',
      'WHATSAPP_CREDENTIALS_INVALID',
      'WHATSAPP_CREDENTIALS_UNAVAILABLE',
    ].includes(failureCode)
      ? 'PROVIDER_AUTHENTICATION_FAILURE'
      : qualityCircuitReason(snapshot);
    if (!reason) return;
    const opened = await repositories.whatsappInstances.openQualityCircuit(
      scope,
      instanceId,
      reason,
      now,
    );
    if (!opened.count) return;
    const recipients =
      await repositories.users.listNotificationRecipients(scope);
    if (recipients.length) {
      await repositories.notifications.createMany(scope, {
        userIds: recipients.map((user) => user.id),
        type: 'WHATSAPP_CIRCUIT_OPEN',
        entityType: 'WhatsAppInstance',
        entityId: instanceId,
        title: `Envios do WhatsApp pausados: ${reason}`,
      });
    }
    logger.error('whatsapp.quality_circuit.opened', {
      organizationId,
      whatsappInstanceId: instanceId,
      reason,
      outboundMessages: snapshot.outboundMessages,
      failedMessages: snapshot.failedMessages,
      contactedRecipients: snapshot.contactedRecipients,
      optedOutRecipients: snapshot.optedOutRecipients,
    });
  }

  private async sendMessage(payload: OutboundMessagePayload) {
    if (this.environment.WHATSAPP_PROVIDER === 'mock') {
      return {
        providerMessageId: `mock-${randomUUID()}`,
        acceptedAt: new Date(),
      };
    }
    if (payload.provider === 'META_CLOUD') return this.sendMetaMessage(payload);
    if (payload.provider !== 'UAZAPI') {
      throw new DeliveryError(
        'Unsupported WhatsApp provider.',
        false,
        'UNSUPPORTED_PROVIDER',
      );
    }
    const instance = await createRepositories(
      getPrismaClient(),
    ).whatsappInstances.findByExternalId(
      { organizationId: payload.organizationId },
      'UAZAPI',
      payload.externalInstanceId,
    );
    if (!instance?.isActive) {
      throw new DeliveryError(
        'WhatsApp instance is unavailable.',
        false,
        'WHATSAPP_INSTANCE_UNAVAILABLE',
      );
    }
    let token: string | undefined;
    try {
      token = instance.accessTokenEncrypted
        ? decryptSecret(
            instance.accessTokenEncrypted,
            this.environment.ENCRYPTION_KEY ?? '',
          )
        : this.environment.WHATSAPP_PROVIDER === 'uazapi'
          ? this.environment.UAZAPI_TOKEN
          : undefined;
    } catch {
      throw new DeliveryError(
        'WhatsApp instance credentials could not be decrypted.',
        false,
        'WHATSAPP_CREDENTIALS_INVALID',
      );
    }
    const baseUrl = instance.uazapiBaseUrl ?? this.environment.UAZAPI_BASE_URL;
    if (!token || !baseUrl) {
      throw new DeliveryError(
        'WhatsApp instance credentials are unavailable.',
        false,
        'WHATSAPP_CREDENTIALS_UNAVAILABLE',
      );
    }
    try {
      const provider = new UazapiWhatsAppProvider(
        new UazapiHttpClient({
          baseUrl,
          token,
          timeoutMs: this.environment.UAZAPI_TIMEOUT_MS,
          maxRetries: 0,
        }),
        {
          instanceId: instance.externalInstanceId,
          webhookSecret: '',
        },
      );
      if (payload.content.kind === 'template')
        throw new DeliveryError(
          'Templates require Meta Cloud.',
          false,
          'UNSUPPORTED_TEMPLATE_PROVIDER',
        );
      if (payload.content.kind === 'choice') {
        return provider.sendChoice({
          organizationId: payload.organizationId,
          recipientPhone: payload.recipientPhone,
          body: payload.content.body,
          options: payload.content.options,
          presentation: payload.content.presentation,
          footer: payload.content.footer,
          listButton: payload.content.listButton,
          clientMessageId: payload.clientMessageId,
        });
      }
      return provider.sendText({
        organizationId: payload.organizationId,
        recipientPhone: payload.recipientPhone,
        text: payload.content.text,
        clientMessageId: payload.clientMessageId,
      });
    } catch (error) {
      if (isUazapiError(error)) {
        throw new DeliveryError(error.message, error.retryable, error.code);
      }
      throw error;
    }
  }

  private async sendMetaMessage(payload: OutboundMessagePayload) {
    const scope = { organizationId: payload.organizationId };
    const repositories = createRepositories(getPrismaClient());
    const context = await repositories.messages.findOutboundPolicyContext(
      scope,
      payload.messageId,
    );
    const instance = context?.whatsappInstance;
    if (
      !context ||
      !instance?.isActive ||
      instance.provider !== 'META_CLOUD' ||
      instance.externalInstanceId !== payload.externalInstanceId ||
      context.conversation.contact.phone !== payload.recipientPhone
    ) {
      throw new DeliveryError(
        'Invalid Meta tenant context.',
        false,
        'WHATSAPP_POLICY_CONTEXT_INVALID',
      );
    }
    if (context.providerMessageId)
      return {
        providerMessageId: context.providerMessageId,
        acceptedAt: context.sentAt ?? new Date(),
      };
    const handoff = async (code: string): Promise<never> => {
      await withTransaction(async (repos) => {
        await repos.conversations.requestHuman(
          scope,
          context.conversationId,
          code,
        );
        const recipients = await repos.users.listNotificationRecipients(scope);
        if (recipients.length && !context.conversation.humanRequestedAt)
          await repos.notifications.createMany(scope, {
            userIds: recipients.map((user) => user.id),
            type: 'WHATSAPP_HUMAN_REQUIRED',
            entityType: 'Conversation',
            entityId: context.conversationId,
            title: 'WhatsApp: envio pendente para atendimento humano',
          });
      });
      throw new DeliveryError(code, false, code);
    };
    if (context.providerSendStartedAt)
      return handoff('META_DELIVERY_UNCERTAIN');
    const sendOnce = async (
      send: () => Promise<{ providerMessageId: string; acceptedAt: Date }>,
    ) => {
      const claimed = await getPrismaClient().message.updateMany({
        where: {
          id: context.id,
          organizationId: scope.organizationId,
          providerSendStartedAt: null,
          providerMessageId: null,
        },
        data: { providerSendStartedAt: new Date() },
      });
      if (!claimed.count) return handoff('META_DELIVERY_UNCERTAIN');
      try {
        return await send();
      } catch (error) {
        // A documented rejection can retry. An ambiguous result retains the durable marker.
        if (
          error instanceof MetaCloudError &&
          error.code !== 'META_DELIVERY_UNCERTAIN'
        )
          await getPrismaClient().message.updateMany({
            where: {
              id: context.id,
              organizationId: scope.organizationId,
              providerMessageId: null,
            },
            data: { providerSendStartedAt: null },
          });
        throw error;
      }
    };
    const now = new Date();
    const consent = context.conversation.contact.whatsappConsents[0];
    const lastInbound = context.conversation.messages[0];
    const open = isInsideWhatsAppServiceWindow(
      lastInbound?.providerTimestamp,
      now,
    );
    if (
      !open &&
      payload.content.kind !== 'template' &&
      payload.fallbackTemplate
    )
      payload = {
        ...payload,
        content: { kind: 'template', ...payload.fallbackTemplate },
      };
    const decision = evaluateMetaOutboundPolicy({
      optedOut: Boolean(context.conversation.contact.optedOutAt),
      hasActiveConsent:
        consent?.action === 'GRANTED' && consent.occurredAt <= now,
      automationPaused: Boolean(context.conversation.automationPausedAt),
      humanAuthored: Boolean(context.createdByUserId),
      circuitClosed: instance.qualityCircuitState === 'CLOSED',
      lastInboundAt: lastInbound?.providerTimestamp,
      hasTemplate: payload.content.kind === 'template',
      now,
    });
    if (decision.action === 'BLOCK')
      throw new DeliveryError(decision.code, false, decision.code);
    if (decision.action === 'HUMAN_REQUIRED') return handoff(decision.code);
    if (
      !instance.accessTokenEncrypted ||
      !instance.metaApiVersion ||
      !instance.metaWabaId
    )
      return handoff('META_CONFIGURATION_REQUIRED');
    let accessToken: string;
    try {
      accessToken = decryptSecret(
        instance.accessTokenEncrypted,
        this.environment.ENCRYPTION_KEY ?? '',
      );
    } catch {
      return handoff('WHATSAPP_CREDENTIALS_INVALID');
    }
    const provider = new MetaCloudWhatsAppProvider({
      phoneNumberId: instance.externalInstanceId,
      accessToken,
      apiVersion: instance.metaApiVersion,
    });
    try {
      if (payload.content.kind === 'template') {
        const content = payload.content;
        // Query the authoritative catalog immediately before sending, including paused/rejected changes.
        const template = (
          await provider.listTemplates(instance.metaWabaId)
        ).find(
          (item) =>
            item.name === content.name &&
            item.language === content.language &&
            item.status === 'APPROVED',
        );
        if (!template) return handoff('META_TEMPLATE_NOT_APPROVED');
        const categories = consent?.categories ?? [];
        if (
          template.category === 'MARKETING' &&
          !categories.includes('MARKETING')
        )
          return handoff('META_MARKETING_CONSENT_REQUIRED');
        if (
          template.category === 'AUTHENTICATION' &&
          !categories.includes('AUTHENTICATION')
        )
          return handoff('META_AUTHENTICATION_CONSENT_REQUIRED');
        if (
          !['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(
            template.category,
          )
        )
          return handoff('META_TEMPLATE_CATEGORY_INVALID');
        await getPrismaClient().message.updateMany({
          where: { id: context.id, organizationId: scope.organizationId },
          data: {
            content: `[Template: ${template.name} / ${template.language}]`,
            rawPayload: {
              templateId: template.id,
              templateName: template.name,
              templateLanguage: template.language,
              templateCategory: template.category,
            },
          },
        });
        return await sendOnce(() =>
          provider.sendTemplate({ ...payload, ...content }),
        );
      }
      const content = payload.content;
      if (content.kind === 'choice')
        return await sendOnce(() =>
          provider.sendChoice({ ...payload, ...content }),
        );
      return await sendOnce(() =>
        provider.sendText({ ...payload, text: content.text }),
      );
    } catch (error) {
      if (error instanceof MetaCloudError && !error.retryable)
        return handoff(error.code);
      throw error;
    }
  }

  private normalizeError(error: unknown): DeliveryError {
    if (error instanceof DeliveryError) return error;
    if (error instanceof MetaCloudError)
      return new DeliveryError(
        error.message,
        error.retryable,
        error.code,
        error.retryAfterMs,
      );
    if (error instanceof OcrProviderError) {
      return new DeliveryError(error.message, error.retryable, error.code);
    }
    if (error instanceof DocumentReaderError) {
      return new DeliveryError(error.message, error.retryable, error.code);
    }
    if (error instanceof z.ZodError) {
      return new DeliveryError(
        'Invalid outbox payload.',
        false,
        'INVALID_PAYLOAD',
      );
    }
    return new DeliveryError('Network delivery failed.', true, 'NETWORK_ERROR');
  }

  private ocrProvider() {
    if (this.environment.OCR_PROVIDER === 'paddleocr') {
      return new PaddleOcrProvider({
        apiUrl: this.environment.PADDLEOCR_API_URL!,
        apiToken: this.environment.PADDLEOCR_API_TOKEN!,
        timeoutMs: this.environment.PADDLEOCR_TIMEOUT_MS,
      });
    }
    return new MockOcrProvider();
  }
}
