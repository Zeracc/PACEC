import { createHash, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type {
  GetMediaInput,
  MediaResult,
  NormalizedWebhookEvent,
  SendMediaInput,
  SendMessageResult,
  SendTextInput,
  VerifyWebhookInput,
  WhatsAppProvider,
} from '@pacec/contracts';
import { z } from 'zod';

import { UazapiError } from './uazapi.error.js';
import { UazapiHttpClient } from './uazapi.http-client.js';

type UazapiWebhookPayload = {
  event: string;
  instance?: { id?: string; status?: string };
  message?: UazapiMessage;
  [key: string]: unknown;
};

type UazapiMessage = {
  id?: string;
  messageid?: string;
  chatid?: string;
  fromMe?: boolean;
  messageTimestamp?: number;
  text?: string;
  content?: {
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
  senderName?: string;
  status?: string | number;
  ack?: string | number;
};

const uazapiWebhookSchema = z
  .object({
    event: z.string().min(1).max(100),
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
          .passthrough()
          .optional(),
        senderName: z.string().max(255).optional(),
        status: z.union([z.string().max(100), z.number().finite()]).optional(),
        ack: z.union([z.string().max(100), z.number().finite()]).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

type UazapiSendResponse = {
  id?: string;
  messageid?: string;
  message?: { id?: string; messageid?: string };
};

type UazapiProviderOptions = {
  instanceId: string;
  webhookSecret: string;
};

/** Uazapi v2 adapter. Its HTTP details do not escape the provider boundary. */
@Injectable()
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

  async normalizeWebhook(payload: unknown): Promise<NormalizedWebhookEvent> {
    const parsed = uazapiWebhookSchema.safeParse(payload);
    if (!parsed.success) throw this.invalidWebhookPayload();
    const webhook = parsed.data as UazapiWebhookPayload;
    const instanceId = webhook.instance?.id ?? this.options.instanceId;
    const message = webhook.message;
    const providerMessageId = message?.messageid ?? message?.id;
    const externalEventId = this.externalEventId(
      instanceId,
      webhook.event,
      providerMessageId,
      payload,
    );

    if (webhook.event === 'messages') {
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
        text: message.text ?? message.content?.text,
        senderName: message.senderName,
        media: this.normalizeMedia(message, providerMessageId),
        rawPayload: payload,
      };
    }

    if (webhook.event === 'messages_update') {
      if (!message || !providerMessageId) throw this.invalidWebhookPayload();
      return {
        provider: 'uazapi',
        externalEventId,
        providerInstanceId: instanceId,
        type: this.messageStatusType(message),
        occurredAt: this.toDate(message.messageTimestamp),
        senderPhone: message.chatid
          ? this.normalizePhone(message.chatid)
          : undefined,
        providerMessageId,
        failureCode:
          this.messageStatusType(message) === 'message.failed'
            ? String(message.status ?? message.ack ?? 'unknown')
            : undefined,
        rawPayload: payload,
      };
    }

    if (webhook.event === 'connection') {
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
    if (!input.signature) return false;
    const actual = Buffer.from(input.signature);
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
    const mimeType = content?.mimeType ?? content?.mimetype;
    if (!content || !mimeType) return undefined;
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
    const date = new Date(value);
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
