import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import type {
  GetMediaInput,
  MediaResult,
  NormalizedWebhookEvent,
  SendChoiceInput,
  SendMediaInput,
  SendMessageResult,
  SendTextInput,
  VerifyWebhookInput,
  WhatsAppProvider,
} from '@pacec/contracts';
import { logger } from '@pacec/logger';
import { z } from 'zod';

import { UazapiError } from './uazapi.error.js';
import { UazapiHttpClient } from './uazapi.http-client.js';

type UazapiWebhookPayload = {
  event?: string | UazapiMessageUpdate;
  EventType?: string;
  instance?: { id?: string; status?: string };
  message?: UazapiMessage;
  [key: string]: unknown;
};

type UazapiMessageUpdate = {
  Chat?: string;
  MessageIDs?: string[];
  Sender?: string;
  Timestamp?: number;
  Type?: string;
  chatid?: string;
};

type UazapiMessageContent = {
  text?: string;
  id?: string;
  mediaId?: string;
  url?: string;
  file?: string;
  mimetype?: string;
  mimeType?: string;
  fileName?: string;
  filename?: string;
  fileLength?: number;
};

type UazapiMessage = {
  id?: string;
  messageid?: string;
  chatid?: string;
  fromMe?: boolean;
  messageTimestamp?: number;
  text?: string;
  content?: string | UazapiMessageContent;
  senderName?: string;
  status?: string | number;
  ack?: string | number;
  buttonOrListid?: string;
  convertOptions?: string;
};

const uazapiWebhookSchema = z
  .object({
    event: z
      .union([
        z.string().min(1).max(100),
        z
          .object({
            Chat: z.string().max(500).optional(),
            MessageIDs: z.array(z.string().min(1).max(500)).optional(),
            Sender: z.string().max(500).optional(),
            Timestamp: z.number().finite().optional(),
            Type: z.string().max(100).optional(),
            chatid: z.string().max(500).optional(),
          })
          .passthrough(),
      ])
      .optional(),
    EventType: z.string().min(1).max(100).optional(),
    instance: z
      .object({
        id: z.string().min(1).max(255).optional(),
        status: z.string().max(100).optional(),
      })
      .passthrough()
      .optional(),
    message: z
      .object({
        id: z.string().min(1).max(500).optional(),
        messageid: z.string().min(1).max(500).optional(),
        chatid: z.string().min(1).max(500).optional(),
        fromMe: z.boolean().optional(),
        messageTimestamp: z.number().finite().optional(),
        text: z.string().max(10_000).optional(),
        content: z
          .union([
            z.string().max(10_000),
            z
              .object({
                text: z.string().max(10_000).optional(),
                id: z.string().max(500).optional(),
                mediaId: z.string().max(500).optional(),
                url: z.string().url().optional(),
                file: z.string().url().optional(),
                mimetype: z.string().max(255).optional(),
                mimeType: z.string().max(255).optional(),
                fileName: z.string().max(255).optional(),
                filename: z.string().max(255).optional(),
                fileLength: z.number().int().nonnegative().optional(),
              })
              .passthrough(),
          ])
          .optional(),
        senderName: z.string().max(255).optional(),
        status: z.union([z.string().max(100), z.number().finite()]).optional(),
        ack: z.union([z.string().max(100), z.number().finite()]).optional(),
        buttonOrListid: z.string().max(500).optional(),
        convertOptions: z.string().max(10_000).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough()
  .refine((payload) => typeof payload.event === 'string' || payload.EventType, {
    message: 'event or EventType is required',
  });

type UazapiSendResponse = {
  id?: string;
  messageid?: string;
  message?: { id?: string; messageid?: string };
};

type UazapiProviderOptions = {
  instanceId: string;
  webhookSecret: string;
  webhookHmacSecret?: string;
};

export function verifyUazapiWebhookHmac(
  rawBody: Uint8Array,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const normalized = signature.trim().replace(/^sha256=/i, '');
  let actual: Buffer | null = null;
  if (/^[a-f0-9]{64}$/i.test(normalized)) {
    actual = Buffer.from(normalized, 'hex');
  } else {
    try {
      const decoded = Buffer.from(normalized, 'base64');
      actual = decoded.length === 32 ? decoded : null;
    } catch {
      actual = null;
    }
  }
  return Boolean(
    actual &&
    actual.length === expected.length &&
    timingSafeEqual(actual, expected),
  );
}

/** Uazapi v2 adapter. Its HTTP details do not escape the provider boundary. */
export class UazapiWhatsAppProvider implements WhatsAppProvider {
  constructor(
    private readonly client: UazapiHttpClient,
    private readonly options: UazapiProviderOptions,
  ) {}

  async sendText(input: SendTextInput): Promise<SendMessageResult> {
    const payload = await this.client.post<UazapiSendResponse>(
      '/send/text',
      {
        number: input.recipientPhone,
        text: input.text,
      },
      input.clientMessageId,
    );
    return this.toSendMessageResult(payload);
  }

  async sendChoice(input: SendChoiceInput): Promise<SendMessageResult> {
    const presentation =
      input.presentation === 'auto' || !input.presentation
        ? input.options.length <= 3
          ? 'button'
          : 'list'
        : input.presentation;
    const choices =
      presentation === 'list'
        ? [
            '[Opções]',
            ...input.options.map((option) =>
              [option.title, option.id, option.description]
                .filter(Boolean)
                .join('|'),
            ),
          ]
        : input.options.map((option) => `${option.title}|${option.id}`);
    try {
      const payload = await this.client.post<UazapiSendResponse>(
        '/send/menu',
        {
          number: input.recipientPhone,
          type: presentation,
          text: input.body,
          choices,
          footerText: input.footer,
          listButton: presentation === 'list' ? input.listButton : undefined,
        },
        input.clientMessageId,
      );
      return this.toSendMessageResult(payload);
    } catch (error) {
      if (!this.shouldFallbackChoiceToText(error)) throw error;
      logger.info('uazapi.menu.fallback_to_text', {
        provider: 'uazapi',
        presentation,
        optionCount: input.options.length,
        errorCode: error.code,
        status: error.status,
      });
      return this.sendText({
        organizationId: input.organizationId,
        recipientPhone: input.recipientPhone,
        text: this.choiceFallbackText(input),
        clientMessageId: `${input.clientMessageId}:text-fallback`,
      });
    }
  }

  private shouldFallbackChoiceToText(error: unknown): error is UazapiError {
    return (
      error instanceof UazapiError &&
      [
        'UAZAPI_BAD_REQUEST',
        'UAZAPI_UPSTREAM_ERROR',
        'UAZAPI_INVALID_RESPONSE',
      ].includes(error.code)
    );
  }

  private choiceFallbackText(input: SendChoiceInput) {
    const normalizedBody = input.body.toLocaleLowerCase('pt-BR');
    const bodyAlreadyListsOptions = input.options.every((option) =>
      normalizedBody.includes(option.title.toLocaleLowerCase('pt-BR')),
    );
    const numberedOptions = bodyAlreadyListsOptions
      ? undefined
      : input.options
          .map(
            (option, index) =>
              `${index + 1}. ${option.title}${
                option.description ? ` — ${option.description}` : ''
              }`,
          )
          .join('\n');
    return [input.body, numberedOptions, input.footer]
      .filter((part): part is string => Boolean(part?.trim()))
      .join('\n\n');
  }

  async sendMedia(input: SendMediaInput): Promise<SendMessageResult> {
    const payload = await this.client.post<UazapiSendResponse>(
      '/send/media',
      {
        number: input.recipientPhone,
        file: input.mediaUrl,
        type: input.mimeType,
        caption: input.caption,
      },
      input.clientMessageId,
    );
    return this.toSendMessageResult(payload);
  }

  async getMedia(input: GetMediaInput): Promise<MediaResult> {
    const payload = await this.client.post<{
      fileURL?: string;
      mimetype?: string;
    }>('/message/download', {
      id: input.mediaId,
      return_base64: false,
      return_link: true,
      generate_mp3: true,
    });
    if (!payload.fileURL || !payload.mimetype) {
      throw new UazapiError(
        'Uazapi media response is incomplete.',
        'UAZAPI_INVALID_RESPONSE',
        false,
      );
    }
    return {
      mediaId: input.mediaId,
      url: payload.fileURL,
      mimeType: payload.mimetype,
    };
  }

  async normalizeWebhook(
    payload: unknown,
    fallbackInstanceId = this.options.instanceId,
  ): Promise<NormalizedWebhookEvent> {
    const parsed = uazapiWebhookSchema.safeParse(payload);
    if (!parsed.success) throw this.invalidWebhookPayload();
    const webhook = parsed.data as UazapiWebhookPayload;
    const event =
      typeof webhook.event === 'string' ? webhook.event : webhook.EventType;
    if (!event) throw this.invalidWebhookPayload();
    const instanceId = webhook.instance?.id ?? fallbackInstanceId;
    const message = webhook.message;
    const messageUpdate =
      typeof webhook.event === 'object' ? webhook.event : undefined;
    const providerMessageId =
      message?.messageid ?? message?.id ?? messageUpdate?.MessageIDs?.[0];
    const externalEventId = this.externalEventId(
      instanceId,
      event,
      providerMessageId,
      payload,
    );

    if (event === 'messages') {
      if (!providerMessageId || !message?.chatid) {
        throw this.invalidWebhookPayload();
      }
      return {
        provider: 'uazapi',
        externalEventId,
        providerInstanceId: instanceId,
        type: message.fromMe ? 'message.sent' : 'message.received',
        occurredAt: this.toDate(message.messageTimestamp),
        senderPhone: this.normalizePhone(message.chatid),
        providerMessageId,
        text:
          message.text ??
          (typeof message.content === 'string'
            ? message.content
            : message.content?.text),
        senderName: message.senderName,
        selection: message.buttonOrListid
          ? {
              id: message.buttonOrListid,
              title: message.text || message.convertOptions || undefined,
            }
          : undefined,
        media: this.normalizeMedia(message, providerMessageId),
        rawPayload: payload,
      };
    }

    if (event === 'messages_update') {
      const updatedMessage =
        message ??
        ({
          messageid: providerMessageId,
          chatid:
            messageUpdate?.chatid ??
            messageUpdate?.Chat ??
            messageUpdate?.Sender,
          messageTimestamp: messageUpdate?.Timestamp,
          status: messageUpdate?.Type,
        } satisfies UazapiMessage);
      if (!providerMessageId) throw this.invalidWebhookPayload();
      return {
        provider: 'uazapi',
        externalEventId,
        providerInstanceId: instanceId,
        type: this.messageStatusType(updatedMessage),
        occurredAt: this.toDate(updatedMessage.messageTimestamp),
        senderPhone: updatedMessage.chatid
          ? this.normalizePhone(updatedMessage.chatid)
          : undefined,
        providerMessageId,
        failureCode:
          this.messageStatusType(updatedMessage) === 'message.failed'
            ? String(updatedMessage.status ?? updatedMessage.ack ?? 'unknown')
            : undefined,
        rawPayload: payload,
      };
    }

    if (event === 'connection') {
      return {
        provider: 'uazapi',
        externalEventId,
        providerInstanceId: instanceId,
        type: 'instance.connection.updated',
        occurredAt: new Date(),
        connectionStatus: this.connectionStatus(webhook),
        rawPayload: payload,
      };
    }

    return {
      provider: 'uazapi',
      externalEventId,
      providerInstanceId: instanceId,
      type: 'unknown',
      occurredAt: new Date(),
      rawPayload: payload,
    };
  }

  async verifyWebhook(input: VerifyWebhookInput): Promise<boolean> {
    if (this.options.webhookHmacSecret) {
      if (!input.signature || !input.rawBody) return false;
      return verifyUazapiWebhookHmac(
        input.rawBody,
        input.signature,
        this.options.webhookHmacSecret,
      );
    }
    if (!input.signature) return false;
    const actual = Buffer.from(input.signature);
    const expected = Buffer.from(this.options.webhookSecret);
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  verifyWebhookRouteSecret(secret: string | undefined): boolean {
    if (!secret) return false;
    const actual = Buffer.from(secret);
    const expected = Buffer.from(this.options.webhookSecret);
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  private toSendMessageResult(payload: UazapiSendResponse): SendMessageResult {
    const providerMessageId =
      payload.messageid ??
      payload.id ??
      payload.message?.messageid ??
      payload.message?.id;
    if (!providerMessageId) {
      throw new UazapiError(
        'Uazapi response does not contain a message identifier.',
        'UAZAPI_INVALID_RESPONSE',
        false,
      );
    }
    return { providerMessageId, acceptedAt: new Date() };
  }

  private normalizeMedia(
    message: UazapiMessage,
    providerMessageId: string,
  ): NormalizedWebhookEvent['media'] {
    const content = message.content;
    if (!content || typeof content === 'string') return undefined;
    const mimeType = content.mimeType ?? content.mimetype;
    if (!mimeType) return undefined;
    return {
      id: providerMessageId,
      url: content.url ?? content.file,
      mimeType,
      fileName: content.fileName ?? content.filename,
      sizeBytes: content.fileLength,
    };
  }

  private toDate(value?: number): Date {
    if (!value) return new Date();
    const date = new Date(value < 1_000_000_000_000 ? value * 1_000 : value);
    return Number.isNaN(date.getTime()) ? new Date() : date;
  }

  private normalizePhone(chatId: string): string {
    return chatId.replace(/@.+$/, '').replace(/\D/g, '');
  }

  private messageStatusType(
    message: UazapiMessage,
  ): Extract<NormalizedWebhookEvent['type'], `message.${string}`> {
    const status = String(message.status ?? message.ack ?? '').toLowerCase();
    if (['read', 'read_ack', '3'].includes(status)) return 'message.read';
    if (['delivered', 'delivery_ack', '2'].includes(status)) {
      return 'message.delivered';
    }
    if (['failed', 'error', '-1'].includes(status)) return 'message.failed';
    return 'message.sent';
  }

  private externalEventId(
    instanceId: string,
    event: string,
    providerMessageId: string | undefined,
    payload: unknown,
  ): string {
    const identity =
      providerMessageId ??
      createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    return `${instanceId}:${event}:${identity}`;
  }

  private connectionStatus(webhook: UazapiWebhookPayload): string {
    const candidates = [
      webhook.status,
      webhook.state,
      webhook.connection,
      webhook.instance?.status,
    ];
    const status = candidates.find((value) => typeof value === 'string');
    return typeof status === 'string' ? status : 'unknown';
  }

  private invalidWebhookPayload(): UazapiError {
    return new UazapiError(
      'Invalid Uazapi webhook payload.',
      'UAZAPI_INVALID_RESPONSE',
      false,
    );
  }
}
