import type { JudicialMessagingStore } from '@pacec/judicial-store';
import {
  MetaCloudWhatsAppProvider,
  normalizeMetaWebhooks,
  UazapiHttpClient,
  UazapiWhatsAppProvider,
  verifyMetaWebhook,
} from '@pacec/whatsapp';
import { z } from 'zod';

export type JudicialUazapiConfig = {
  providerKind: 'UAZAPI';
  organizationId: string;
  instanceId: string;
  hmac: boolean;
  provider: UazapiWhatsAppProvider;
};
export type JudicialMetaConfig = {
  providerKind: 'META_CLOUD';
  organizationId: string;
  instanceId: string;
  verifyToken: string;
  appSecret: string;
  wabaId: string;
  fallbackTemplateName?: string;
  fallbackTemplateLanguage: string;
  provider: MetaCloudWhatsAppProvider;
};
export type JudicialWhatsAppConfig = JudicialUazapiConfig | JudicialMetaConfig;

export function loadJudicialWhatsApp(
  env: NodeJS.ProcessEnv = process.env,
): JudicialWhatsAppConfig | null {
  if (env.JURIDICO_ENABLE_WHATSAPP !== 'true') return null;
  const common = z
    .object({
      JURIDICO_ORGANIZATION_ID: z.string().uuid(),
      JURIDICO_WHATSAPP_PROVIDER: z
        .enum(['UAZAPI', 'META_CLOUD'])
        .default('UAZAPI'),
    })
    .safeParse(env);
  if (!common.success)
    throw new Error('JURIDICO_WHATSAPP_CONFIGURATION_INVALID');
  if (common.data.JURIDICO_WHATSAPP_PROVIDER === 'META_CLOUD') {
    const config = z
      .object({
        JURIDICO_ORGANIZATION_ID: z.string().uuid(),
        JURIDICO_META_PHONE_NUMBER_ID: z.string().regex(/^\d+$/),
        JURIDICO_META_WABA_ID: z.string().regex(/^\d+$/),
        JURIDICO_META_ACCESS_TOKEN: z.string().min(16),
        JURIDICO_META_APP_SECRET: z.string().min(16),
        JURIDICO_META_WEBHOOK_VERIFY_TOKEN: z.string().min(16),
        JURIDICO_META_API_VERSION: z
          .string()
          .regex(/^v\d+\.\d+$/)
          .default('v25.0'),
        JURIDICO_META_FALLBACK_TEMPLATE_NAME: z.string().min(1).optional(),
        JURIDICO_META_FALLBACK_TEMPLATE_LANGUAGE: z
          .string()
          .min(2)
          .default('pt_BR'),
      })
      .safeParse(env);
    if (!config.success)
      throw new Error('JURIDICO_WHATSAPP_CONFIGURATION_INVALID');
    const value = config.data;
    return {
      providerKind: 'META_CLOUD',
      organizationId: value.JURIDICO_ORGANIZATION_ID,
      instanceId: value.JURIDICO_META_PHONE_NUMBER_ID,
      verifyToken: value.JURIDICO_META_WEBHOOK_VERIFY_TOKEN,
      appSecret: value.JURIDICO_META_APP_SECRET,
      wabaId: value.JURIDICO_META_WABA_ID,
      fallbackTemplateName: value.JURIDICO_META_FALLBACK_TEMPLATE_NAME,
      fallbackTemplateLanguage: value.JURIDICO_META_FALLBACK_TEMPLATE_LANGUAGE,
      provider: new MetaCloudWhatsAppProvider({
        phoneNumberId: value.JURIDICO_META_PHONE_NUMBER_ID,
        accessToken: value.JURIDICO_META_ACCESS_TOKEN,
        appSecret: value.JURIDICO_META_APP_SECRET,
        apiVersion: value.JURIDICO_META_API_VERSION,
        timeoutMs: 15_000,
      }),
    };
  }
  const config = z
    .object({
      JURIDICO_ORGANIZATION_ID: z.string().uuid(),
      JURIDICO_UAZAPI_INSTANCE_ID: z.string().min(1).max(255),
      JURIDICO_UAZAPI_BASE_URL: z
        .string()
        .url()
        .refine((s) => new URL(s).protocol === 'https:'),
      JURIDICO_UAZAPI_TOKEN: z.string().min(1),
      JURIDICO_UAZAPI_WEBHOOK_SECRET: z
        .string()
        .min(32)
        .regex(/^[A-Za-z0-9_-]+$/),
      JURIDICO_UAZAPI_HMAC_SECRET: z.string().min(32).optional(),
    })
    .safeParse(env);
  if (!config.success)
    throw new Error('JURIDICO_WHATSAPP_CONFIGURATION_INVALID');
  const value = config.data;
  return {
    providerKind: 'UAZAPI' as const,
    organizationId: value.JURIDICO_ORGANIZATION_ID,
    instanceId: value.JURIDICO_UAZAPI_INSTANCE_ID,
    hmac: Boolean(value.JURIDICO_UAZAPI_HMAC_SECRET),
    provider: new UazapiWhatsAppProvider(
      new UazapiHttpClient({
        baseUrl: value.JURIDICO_UAZAPI_BASE_URL,
        token: value.JURIDICO_UAZAPI_TOKEN,
        timeoutMs: 15_000,
        maxRetries: 0,
      }),
      {
        instanceId: value.JURIDICO_UAZAPI_INSTANCE_ID,
        webhookSecret: value.JURIDICO_UAZAPI_WEBHOOK_SECRET,
        webhookHmacSecret: value.JURIDICO_UAZAPI_HMAC_SECRET,
      },
    ),
  };
}

export async function acceptJudicialWebhook(
  config: JudicialUazapiConfig,
  store: JudicialMessagingStore,
  input: {
    instance: string;
    secret: string;
    payload: unknown;
    signature?: string;
    rawBody?: Uint8Array;
  },
) {
  if (
    input.instance !== config.instanceId ||
    !config.provider.verifyWebhookRouteSecret(input.secret) ||
    !(await config.provider.verifyWebhook({
      signature: config.hmac ? input.signature : input.secret,
      rawBody: input.rawBody,
    }))
  )
    throw new Error('JUDICIAL_WEBHOOK_UNAUTHORIZED');
  // Only direct phone chats; groups, broadcast and LID identifiers cannot prove the sender's phone.
  const shape = z
    .object({
      message: z
        .object({ chatid: z.string().optional() })
        .passthrough()
        .optional(),
    })
    .passthrough()
    .safeParse(input.payload);
  const chat = shape.success ? shape.data.message?.chatid : undefined;
  const event = await config.provider.normalizeWebhook(input.payload);
  if (event.providerInstanceId !== config.instanceId)
    throw new Error('JUDICIAL_WEBHOOK_UNAUTHORIZED');
  if (
    event.type !== 'message.received' ||
    !chat ||
    !/^\d{10,15}@s\.whatsapp\.net$/.test(chat) ||
    !event.senderPhone ||
    !event.providerMessageId
  )
    return { ignored: true };
  return store.accept({
    organizationId: config.organizationId,
    instanceId: config.instanceId,
    externalId: event.providerMessageId,
    phone: `+${event.senderPhone}`,
    name: event.senderName,
    text: event.text ?? '',
  });
}

export async function acceptJudicialMetaWebhook(
  config: JudicialMetaConfig,
  store: JudicialMessagingStore,
  input: {
    payload: unknown;
    signature?: string;
    rawBody?: Uint8Array;
  },
) {
  if (
    !input.rawBody ||
    !verifyMetaWebhook(input.rawBody, input.signature, config.appSecret)
  )
    throw new Error('JUDICIAL_WEBHOOK_UNAUTHORIZED');
  const events = normalizeMetaWebhooks(input.payload);
  let accepted = 0;
  for (const event of events) {
    if (event.providerInstanceId !== config.instanceId)
      throw new Error('JUDICIAL_WEBHOOK_UNAUTHORIZED');
    if (
      event.type.startsWith('message.') &&
      event.type !== 'message.received'
    ) {
      if (event.providerMessageId) {
        const status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | undefined = (
          {
            'message.sent': 'SENT',
            'message.delivered': 'DELIVERED',
            'message.read': 'READ',
            'message.failed': 'FAILED',
          } as Record<
            string,
            'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | undefined
          >
        )[event.type];
        if (status)
          await store.updateDeliveryStatus(
            config.organizationId,
            config.instanceId,
            event.providerMessageId,
            status,
          );
      }
      continue;
    }
    if (!event.senderPhone || !event.providerMessageId) continue;
    await store.accept({
      organizationId: config.organizationId,
      instanceId: config.instanceId,
      externalId: event.providerMessageId,
      phone: `+${event.senderPhone}`,
      name: event.senderName,
      text: event.text ?? '',
    });
    accepted++;
  }
  return { accepted: true, events: accepted };
}

export class JudicialDeliveryProcessor {
  private current?: Promise<unknown>;
  private stopped = false;
  constructor(
    private readonly store: JudicialMessagingStore,
    private readonly config: JudicialWhatsAppConfig,
  ) {}
  tick() {
    if (this.stopped) return Promise.resolve();
    return (this.current ??= this.store
      .dispatchOne(
        this.config.organizationId,
        this.config.instanceId,
        (input) => this.send(input),
      )
      .finally(() => {
        this.current = undefined;
      }));
  }
  private async send(input: {
    organizationId: string;
    recipientPhone: string;
    text: string;
    clientMessageId: string;
    receivedAt: Date;
  }) {
    const config = this.config;
    if (
      config.providerKind !== 'META_CLOUD' ||
      Date.now() - input.receivedAt.getTime() < 24 * 60 * 60 * 1_000
    )
      return config.provider.sendText(input);
    if (!config.fallbackTemplateName)
      throw new Error('JUDICIAL_META_TEMPLATE_REQUIRED');
    const templates = await config.provider.listTemplates(config.wabaId);
    const approved = templates.find(
      (template) =>
        template.name === config.fallbackTemplateName &&
        template.language === config.fallbackTemplateLanguage &&
        template.status === 'APPROVED' &&
        template.category === 'UTILITY',
    );
    if (!approved) throw new Error('JUDICIAL_META_TEMPLATE_NOT_APPROVED');
    return config.provider.sendTemplate({
      ...input,
      name: approved.name,
      language: approved.language,
      components: [
        { type: 'body', parameters: [{ type: 'text', text: input.text }] },
      ],
    });
  }
  async stop() {
    this.stopped = true;
    await this.current;
  }
}
