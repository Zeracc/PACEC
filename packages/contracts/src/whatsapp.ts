export type WhatsAppProviderName = 'UAZAPI' | 'META_CLOUD';

export type SendTextInput = {
  organizationId: string;
  recipientPhone: string;
  text: string;
  clientMessageId?: string;
};

export type SendMediaInput = {
  organizationId: string;
  recipientPhone: string;
  mediaUrl: string;
  mimeType: string;
  caption?: string;
  clientMessageId?: string;
};

export type ChoiceOption = {
  id: string;
  title: string;
  description?: string;
};

export type SendChoiceInput = {
  organizationId: string;
  recipientPhone: string;
  body: string;
  options: ChoiceOption[];
  presentation?: 'auto' | 'button' | 'list';
  footer?: string;
  listButton?: string;
  clientMessageId?: string;
};

export type GetMediaInput = {
  organizationId: string;
  mediaId: string;
};

export type SendMessageResult = {
  providerMessageId: string;
  acceptedAt: Date;
};

export type MediaResult = {
  mediaId: string;
  url: string;
  mimeType: string;
  fileName?: string;
};

export type NormalizedWebhookEvent = {
  provider: string;
  externalEventId: string;
  providerInstanceId?: string;
  type:
    | 'message.received'
    | 'message.sent'
    | 'message.delivered'
    | 'message.read'
    | 'message.failed'
    | 'instance.connection.updated'
    | 'unknown';
  occurredAt: Date;
  senderPhone?: string;
  providerMessageId?: string;
  clientMessageId?: string;
  text?: string;
  senderName?: string;
  connectionStatus?: string;
  failureCode?: string;
  selection?: {
    id: string;
    title?: string;
  };
  media?: {
    id: string;
    url?: string;
    mimeType: string;
    fileName?: string;
    sizeBytes?: number;
  };
  rawPayload: unknown;
};

export type VerifyWebhookInput = {
  signature?: string;
  challenge?: string;
  rawBody?: Uint8Array;
};

/** Provider-agnostic contract used by the application domain. */
export interface WhatsAppProvider {
  sendText(input: SendTextInput): Promise<SendMessageResult>;
  sendChoice(input: SendChoiceInput): Promise<SendMessageResult>;
  sendMedia(input: SendMediaInput): Promise<SendMessageResult>;
  getMedia(input: GetMediaInput): Promise<MediaResult>;
  normalizeWebhook(payload: unknown): Promise<NormalizedWebhookEvent>;
  verifyWebhook(input: VerifyWebhookInput): Promise<boolean>;
}
