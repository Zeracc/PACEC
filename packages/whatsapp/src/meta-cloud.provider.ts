import { createHmac, timingSafeEqual } from 'node:crypto';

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
import { z } from 'zod';

export class MetaCloudError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
    readonly retryAfterMs?: number,
  ) {
    super(code);
    this.name = 'MetaCloudError';
  }
}

export type MetaTemplate = {
  id: string;
  name: string;
  language: string;
  status: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  components?: unknown[];
};

export type MetaTemplateInput = {
  organizationId: string;
  recipientPhone: string;
  name: string;
  language: string;
  components?: unknown[];
  clientMessageId?: string;
};

export function verifyMetaWebhook(
  rawBody: Uint8Array,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature))
    return false;
  return timingSafeEqual(
    createHmac('sha256', secret).update(rawBody).digest(),
    Buffer.from(signature.slice(7), 'hex'),
  );
}

const inbound = z
  .object({
    id: z.string().min(1),
    from: z.string().regex(/^\d+$/),
    timestamp: z.string().regex(/^\d+$/),
    type: z.string(),
    text: z.object({ body: z.string() }).optional(),
    button: z.object({ payload: z.string(), text: z.string() }).optional(),
    interactive: z
      .object({
        button_reply: z
          .object({ id: z.string(), title: z.string() })
          .optional(),
        list_reply: z
          .object({
            id: z.string(),
            title: z.string(),
            description: z.string().optional(),
          })
          .optional(),
      })
      .optional(),
  })
  .passthrough();
const envelope = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(
        z.object({
          field: z.string(),
          value: z
            .object({
              metadata: z
                .object({ phone_number_id: z.string() })
                .passthrough()
                .optional(),
              contacts: z
                .array(
                  z.object({
                    wa_id: z.string(),
                    profile: z.object({ name: z.string() }).optional(),
                  }),
                )
                .optional(),
              messages: z.array(inbound).optional(),
              statuses: z
                .array(
                  z.object({
                    id: z.string(),
                    biz_opaque_callback_data: z.string().optional(),
                    status: z.enum(['sent', 'delivered', 'read', 'failed']),
                    timestamp: z.string().regex(/^\d+$/),
                    recipient_id: z.string(),
                    errors: z
                      .array(z.object({ code: z.number() }).passthrough())
                      .optional(),
                  }),
                )
                .optional(),
            })
            .passthrough(),
        }),
      ),
    }),
  ),
});

/** Expand every entry/change/message/status; event identity is independent of batching. */
export function normalizeMetaWebhooks(
  payload: unknown,
): NormalizedWebhookEvent[] {
  const parsed = envelope.parse(payload);
  const events: NormalizedWebhookEvent[] = [];
  for (const entry of parsed.entry)
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const value = change.value;
      const phoneId = value.metadata?.phone_number_id;
      if (!phoneId) throw new MetaCloudError('META_INVALID_WEBHOOK');
      for (const message of value.messages ?? []) {
        const selection =
          message.interactive?.button_reply ??
          message.interactive?.list_reply ??
          (message.button
            ? { id: message.button.payload, title: message.button.text }
            : undefined);
        const media = [
          'image',
          'audio',
          'video',
          'document',
          'sticker',
        ].includes(message.type)
          ? z
              .object({
                id: z.string(),
                mime_type: z.string(),
                filename: z.string().optional(),
                caption: z.string().optional(),
              })
              .parse(message[message.type])
          : undefined;
        events.push({
          provider: 'meta_cloud',
          providerInstanceId: phoneId,
          externalEventId: `${phoneId}:received:${message.id}`,
          type: 'message.received',
          occurredAt: new Date(Number(message.timestamp) * 1000),
          senderPhone: message.from,
          senderName: value.contacts?.find(
            (contact) => contact.wa_id === message.from,
          )?.profile?.name,
          providerMessageId: message.id,
          text: message.text?.body ?? selection?.title ?? media?.caption,
          selection,
          media: media
            ? {
                id: media.id,
                mimeType: media.mime_type.split(';')[0]!.trim(),
                fileName: media.filename,
              }
            : undefined,
          rawPayload: payload,
        });
      }
      for (const status of value.statuses ?? [])
        events.push({
          provider: 'meta_cloud',
          providerInstanceId: phoneId,
          externalEventId: `${phoneId}:${status.status}:${status.id}`,
          type: `message.${status.status}`,
          occurredAt: new Date(Number(status.timestamp) * 1000),
          providerMessageId: status.id,
          senderPhone: status.recipient_id,
          clientMessageId: status.biz_opaque_callback_data,
          failureCode: status.errors?.[0]
            ? String(status.errors[0].code)
            : undefined,
          rawPayload: payload,
        });
    }
  return events;
}

export class MetaCloudWhatsAppProvider implements WhatsAppProvider {
  constructor(
    private readonly options: {
      phoneNumberId: string;
      accessToken: string;
      apiVersion: string;
      appSecret?: string;
      timeoutMs?: number;
      fetch?: typeof fetch;
    },
  ) {
    if (
      !/^v\d+\.\d+$/.test(options.apiVersion) ||
      !/^\d+$/.test(options.phoneNumberId)
    )
      throw new MetaCloudError('META_CONFIGURATION_INVALID');
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(
        `https://graph.facebook.com/${this.options.apiVersion}/${path}`,
        {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            Authorization: `Bearer ${this.options.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 15000),
        },
      );
    } catch {
      // A timed-out POST may already have been accepted. Never blindly resend it.
      throw new MetaCloudError(
        body === undefined ? 'META_NETWORK_ERROR' : 'META_DELIVERY_UNCERTAIN',
        body === undefined,
      );
    }
    const data = (await response.json().catch(() => null)) as {
      error?: { code?: number; is_transient?: boolean };
    } | null;
    if (!response.ok) {
      const code = data?.error?.code;
      if (body !== undefined && response.status >= 500 && code === undefined)
        throw new MetaCloudError('META_DELIVERY_UNCERTAIN');
      const retryable =
        response.status === 429 ||
        [4, 17, 32, 613, 80007, 130429, 131056, 131000, 131016].includes(
          code ?? 0,
        ) ||
        Boolean(data?.error?.is_transient);
      const retry = response.headers.get('retry-after');
      const delay = retry
        ? /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : Math.max(0, Date.parse(retry) - Date.now())
        : undefined;
      throw new MetaCloudError(
        `META_${code ?? response.status}`,
        retryable || (body === undefined && response.status >= 500),
        Number.isFinite(delay) ? delay : undefined,
      );
    }
    if (!data)
      throw new MetaCloudError(
        body === undefined
          ? 'META_INVALID_RESPONSE'
          : 'META_DELIVERY_UNCERTAIN',
      );
    return data as T;
  }

  private async send(
    to: string,
    content: Record<string, unknown>,
    clientMessageId?: string,
  ): Promise<SendMessageResult> {
    const recipient = to.replace(/^\+/, '');
    if (!/^\d{10,15}$/.test(recipient))
      throw new MetaCloudError('META_RECIPIENT_INVALID');
    const data = await this.request<{ messages?: { id: string }[] }>(
      `${this.options.phoneNumberId}/messages`,
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        ...content,
        biz_opaque_callback_data: clientMessageId,
      },
    );
    if (!data.messages?.[0]?.id)
      throw new MetaCloudError('META_DELIVERY_UNCERTAIN');
    return { providerMessageId: data.messages[0].id, acceptedAt: new Date() };
  }
  sendText(input: SendTextInput) {
    return this.send(
      input.recipientPhone,
      { type: 'text', text: { body: input.text } },
      input.clientMessageId,
    );
  }
  sendTemplate(input: MetaTemplateInput) {
    return this.send(
      input.recipientPhone,
      {
        type: 'template',
        template: {
          name: input.name,
          language: { code: input.language },
          components: input.components,
        },
      },
      input.clientMessageId,
    );
  }
  sendMedia(input: SendMediaInput) {
    const type = input.mimeType.startsWith('image/')
      ? 'image'
      : input.mimeType.startsWith('audio/')
        ? 'audio'
        : input.mimeType.startsWith('video/')
          ? 'video'
          : 'document';
    return this.send(
      input.recipientPhone,
      {
        type,
        [type]: {
          link: input.mediaUrl,
          ...(type !== 'audio' ? { caption: input.caption } : {}),
        },
      },
      input.clientMessageId,
    );
  }
  sendChoice(input: SendChoiceInput) {
    const button =
      input.presentation === 'button' ||
      (input.presentation !== 'list' && input.options.length <= 3);
    if (
      !input.options.length ||
      input.options.length > (button ? 3 : 10) ||
      input.options.some((option) => option.title.length > (button ? 20 : 24))
    )
      throw new MetaCloudError('META_INVALID_CHOICES');
    return this.send(
      input.recipientPhone,
      {
        type: 'interactive',
        interactive: {
          type: button ? 'button' : 'list',
          body: { text: input.body },
          ...(input.footer ? { footer: { text: input.footer } } : {}),
          action: button
            ? {
                buttons: input.options.map((option) => ({
                  type: 'reply',
                  reply: { id: option.id, title: option.title },
                })),
              }
            : {
                button: input.listButton ?? 'Ver opções',
                sections: [{ rows: input.options }],
              },
        },
      },
      input.clientMessageId,
    );
  }
  async listTemplates(wabaId: string): Promise<MetaTemplate[]> {
    if (!/^\d+$/.test(wabaId)) throw new MetaCloudError('META_WABA_INVALID');
    const templates: MetaTemplate[] = [];
    let after: string | undefined;
    do {
      const page: {
        data: MetaTemplate[];
        paging?: { next?: string; cursors?: { after?: string } };
      } = await this.request(
        `${wabaId}/message_templates?fields=id,name,language,status,category,components&limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`,
      );
      templates.push(...page.data);
      after = page.paging?.next ? page.paging.cursors?.after : undefined;
    } while (after);
    return templates;
  }
  async getMedia(input: GetMediaInput): Promise<MediaResult> {
    const media = await this.request<{ url: string; mime_type: string }>(
      encodeURIComponent(input.mediaId),
    );
    return {
      mediaId: input.mediaId,
      url: media.url,
      mimeType: media.mime_type,
    };
  }
  async downloadMedia(
    input: GetMediaInput,
    maxBytes: number,
  ): Promise<Uint8Array> {
    // Resolve the media ID on every attempt: Meta download URLs expire after five minutes.
    for (let attempt = 0; attempt < 2; attempt++) {
      const media = await this.getMedia(input);
      const url = new URL(media.url);
      if (
        url.protocol !== 'https:' ||
        !(
          url.hostname.endsWith('.facebook.com') ||
          url.hostname.endsWith('.fbcdn.net') ||
          url.hostname === 'lookaside.fbsbx.com'
        )
      )
        throw new MetaCloudError('META_MEDIA_URL_INVALID');
      const response = await (this.options.fetch ?? fetch)(url, {
        headers: { Authorization: `Bearer ${this.options.accessToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15000),
      });
      if ([401, 403, 404].includes(response.status) && attempt === 0) continue;
      if (!response.ok || !response.body)
        throw new MetaCloudError('META_MEDIA_DOWNLOAD_FAILED', true);
      if (Number(response.headers.get('content-length')) > maxBytes) {
        await response.body.cancel();
        throw new MetaCloudError('MEDIA_TOO_LARGE');
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) {
          await reader.cancel();
          throw new MetaCloudError('MEDIA_TOO_LARGE');
        }
        chunks.push(value);
      }
      return Buffer.concat(chunks);
    }
    throw new MetaCloudError('META_MEDIA_DOWNLOAD_FAILED');
  }
  async normalizeWebhook(payload: unknown) {
    const events = normalizeMetaWebhooks(payload);
    if (events.length !== 1)
      throw new MetaCloudError('META_USE_BATCH_NORMALIZER');
    return events[0]!;
  }
  async verifyWebhook(input: VerifyWebhookInput) {
    return Boolean(
      input.rawBody &&
      verifyMetaWebhook(
        input.rawBody,
        input.signature,
        this.options.appSecret ?? '',
      ),
    );
  }
}
