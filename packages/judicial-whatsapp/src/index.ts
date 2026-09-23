import { createHash, timingSafeEqual } from 'node:crypto';

import { decryptSecret } from '@pacec/config/secret-crypto';
import type {
  JudicialMessagingStore,
  JudicialWhatsAppInstance,
} from '@pacec/judicial-store';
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
  webhookSecretHash: string;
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

export type JudicialWhatsAppEnvironment = {
  encryptionKey: string;
  metaAppSecret?: string;
  metaWebhookVerifyToken?: string;
  uazapiBaseUrl?: string;
  uazapiWebhookHmacSecret?: string;
};

const optionalEnvironmentValue = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? undefined : value,
    schema.optional(),
  );

export function loadJudicialWhatsAppEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): JudicialWhatsAppEnvironment | null {
  if (env.JURIDICO_ENABLE_WHATSAPP !== 'true') return null;
  const parsed = z
    .object({
      ENCRYPTION_KEY: z
        .string()
        .refine(
          (value) => Buffer.from(value, 'base64').byteLength === 32,
          'A 32-byte base64 encryption key is required.',
        ),
      META_APP_SECRET: optionalEnvironmentValue(z.string().min(16)),
      META_WEBHOOK_VERIFY_TOKEN: optionalEnvironmentValue(z.string().min(16)),
      UAZAPI_BASE_URL: optionalEnvironmentValue(
        z
          .string()
          .url()
          .refine((value) => new URL(value).protocol === 'https:'),
      ),
      UAZAPI_WEBHOOK_HMAC_SECRET: optionalEnvironmentValue(z.string().min(32)),
    })
    .safeParse(env);
  if (!parsed.success)
    throw new Error('JURIDICO_WHATSAPP_CONFIGURATION_INVALID');
  return {
    encryptionKey: parsed.data.ENCRYPTION_KEY,
    metaAppSecret: parsed.data.META_APP_SECRET,
    metaWebhookVerifyToken: parsed.data.META_WEBHOOK_VERIFY_TOKEN,
    uazapiBaseUrl: parsed.data.UAZAPI_BASE_URL,
    uazapiWebhookHmacSecret: parsed.data.UAZAPI_WEBHOOK_HMAC_SECRET,
  };
}

export function resolveJudicialWhatsApp(
  environment: JudicialWhatsAppEnvironment,
  instance: JudicialWhatsAppInstance,
): JudicialWhatsAppConfig {
  if (!instance.accessTokenEncrypted)
    throw new Error('JUDICIAL_WHATSAPP_CREDENTIALS_MISSING');
  const accessToken = decryptSecret(
    instance.accessTokenEncrypted,
    environment.encryptionKey,
  );
  if (instance.provider === 'META_CLOUD') {
    if (
      !environment.metaAppSecret ||
      !environment.metaWebhookVerifyToken ||
      !instance.metaWabaId ||
      !instance.metaApiVersion
    )
      throw new Error('JUDICIAL_META_CONFIGURATION_INVALID');
    return {
      providerKind: 'META_CLOUD',
      organizationId: instance.organizationId,
      instanceId: instance.externalInstanceId,
      verifyToken: environment.metaWebhookVerifyToken,
      appSecret: environment.metaAppSecret,
      wabaId: instance.metaWabaId,
      fallbackTemplateName: instance.metaJudicialTemplateName ?? undefined,
      fallbackTemplateLanguage:
        instance.metaJudicialTemplateLanguage ?? 'pt_BR',
      provider: new MetaCloudWhatsAppProvider({
        phoneNumberId: instance.externalInstanceId,
        accessToken,
        apiVersion: instance.metaApiVersion,
        timeoutMs: 15_000,
      }),
    };
  }
  const baseUrl = instance.uazapiBaseUrl ?? environment.uazapiBaseUrl;
  if (!baseUrl || !instance.webhookSecretHash)
    throw new Error('JUDICIAL_UAZAPI_CONFIGURATION_INVALID');
  return {
    providerKind: 'UAZAPI' as const,
    organizationId: instance.organizationId,
    instanceId: instance.externalInstanceId,
    webhookSecretHash: instance.webhookSecretHash,
    hmac: Boolean(environment.uazapiWebhookHmacSecret),
    provider: new UazapiWhatsAppProvider(
      new UazapiHttpClient({
        baseUrl,
        token: accessToken,
        timeoutMs: 15_000,
        maxRetries: 0,
      }),
      {
        instanceId: instance.externalInstanceId,
        webhookSecret: '',
        webhookHmacSecret: environment.uazapiWebhookHmacSecret,
      },
    ),
  };
}

function verifyRouteSecret(received: string, expectedHash: string) {
  if (!received || !/^[a-f0-9]{64}$/i.test(expectedHash)) return false;
  const actual = createHash('sha256').update(received).digest();
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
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
    !verifyRouteSecret(input.secret, config.webhookSecretHash) ||
    (config.hmac &&
      !(await config.provider.verifyWebhook({
        signature: input.signature,
        rawBody: input.rawBody,
      })))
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
    selectionId: event.selection?.id,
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
    if (await acceptJudicialMetaEvent(config, store, event)) accepted++;
  }
  return { accepted: true, events: accepted };
}

export async function acceptJudicialMetaEvent(
  config: JudicialMetaConfig,
  store: JudicialMessagingStore,
  event: ReturnType<typeof normalizeMetaWebhooks>[number],
) {
  if (event.providerInstanceId !== config.instanceId)
    throw new Error('JUDICIAL_WEBHOOK_UNAUTHORIZED');
  if (event.type.startsWith('message.') && event.type !== 'message.received') {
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
          // A Meta manda o motivo junto com a falha e o normalizador já o
          // extrai; sem passar aqui, o painel mostra a falha sem causa.
          event.failureCode,
        );
    }
    return false;
  }
  if (!event.senderPhone || !event.providerMessageId) return false;
  await store.accept({
    organizationId: config.organizationId,
    instanceId: config.instanceId,
    externalId: event.providerMessageId,
    phone: `+${event.senderPhone}`,
    name: event.senderName,
    text: event.text ?? '',
    selectionId: event.selection?.id,
  });
  return true;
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
    interactive?: {
      footer?: string;
      options: readonly { id: string; title: string; description?: string }[];
      presentation?: 'button' | 'list';
      listButton?: string;
    };
  }) {
    const config = this.config;
    if (
      config.providerKind !== 'META_CLOUD' ||
      Date.now() - input.receivedAt.getTime() < 24 * 60 * 60 * 1_000
    ) {
      if (!input.interactive) return config.provider.sendText(input);
      // The office menu fits three reply buttons; the service and slot
      // catalogues are longer and travel as a list.
      return config.provider.sendChoice({
        organizationId: input.organizationId,
        recipientPhone: input.recipientPhone,
        body: input.text,
        options: [...input.interactive.options],
        presentation: input.interactive.presentation ?? 'button',
        footer: input.interactive.footer,
        listButton: input.interactive.listButton,
        clientMessageId: input.clientMessageId,
      });
    }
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
