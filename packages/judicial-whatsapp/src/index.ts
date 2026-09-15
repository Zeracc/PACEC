import type { JudicialMessagingStore } from '@pacec/judicial-store';
import { UazapiHttpClient, UazapiWhatsAppProvider } from '@pacec/whatsapp';
import { z } from 'zod';

export function loadJudicialWhatsApp(env: NodeJS.ProcessEnv = process.env) {
  if (env.JURIDICO_ENABLE_WHATSAPP !== 'true') return null;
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
export type JudicialWhatsAppConfig = NonNullable<
  ReturnType<typeof loadJudicialWhatsApp>
>;

export async function acceptJudicialWebhook(
  config: JudicialWhatsAppConfig,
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
        (input) => this.config.provider.sendText(input),
      )
      .finally(() => {
        this.current = undefined;
      }));
  }
  async stop() {
    this.stopped = true;
    await this.current;
  }
}
