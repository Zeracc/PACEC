import { randomUUID, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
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

type MockWebhookPayload = {
  eventId?: string;
  type?: NormalizedWebhookEvent['type'];
  occurredAt?: string;
  senderPhone?: string;
  providerMessageId?: string;
  text?: string;
  media?: NormalizedWebhookEvent['media'];
};

@Injectable()
export class MockWhatsAppProvider implements WhatsAppProvider {
  constructor(private readonly webhookSecret: string) {}

  async sendText(input: SendTextInput): Promise<SendMessageResult> {
    void input;
    return this.acceptMessage();
  }

  async sendChoice(input: SendChoiceInput): Promise<SendMessageResult> {
    return {
      providerMessageId: input.clientMessageId ?? `mock-choice-${randomUUID()}`,
      acceptedAt: new Date(),
    };
  }

  async sendMedia(input: SendMediaInput): Promise<SendMessageResult> {
    void input;
    return this.acceptMessage();
  }

  async getMedia(input: GetMediaInput): Promise<MediaResult> {
    return {
      mediaId: input.mediaId,
      url: `https://mock.whatsapp.local/media/${encodeURIComponent(input.mediaId)}`,
      mimeType: 'application/octet-stream',
    };
  }

  async normalizeWebhook(payload: unknown): Promise<NormalizedWebhookEvent> {
    if (
      !this.isMockWebhookPayload(payload) ||
      !payload.eventId ||
      !payload.type
    ) {
      throw new Error('Invalid mock WhatsApp webhook payload.');
    }
    return {
      provider: 'mock',
      externalEventId: payload.eventId,
      type: payload.type,
      occurredAt: payload.occurredAt
        ? new Date(payload.occurredAt)
        : new Date(),
      senderPhone: payload.senderPhone,
      providerMessageId: payload.providerMessageId,
      text: payload.text,
      media: payload.media,
      rawPayload: payload,
    };
  }

  async verifyWebhook(input: VerifyWebhookInput): Promise<boolean> {
    if (!input.signature) return false;
    const received = Buffer.from(input.signature);
    const expected = Buffer.from(this.webhookSecret);
    return (
      received.length === expected.length && timingSafeEqual(received, expected)
    );
  }

  private acceptMessage(): SendMessageResult {
    return {
      providerMessageId: `mock-${randomUUID()}`,
      acceptedAt: new Date(),
    };
  }

  private isMockWebhookPayload(value: unknown): value is MockWebhookPayload {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
