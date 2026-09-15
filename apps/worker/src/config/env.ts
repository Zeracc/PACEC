import {
  deploymentEnvironmentSchema,
  parseEnvironment,
  z,
} from '@pacec/config';

const workerEnvironmentSchema = z
  .object({
    NODE_ENV: deploymentEnvironmentSchema.default('development'),
    DATABASE_URL: z.string().url(),
    WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).default(30_000),
    WORKER_HEALTH_FILE: z.string().optional(),
    OCR_PROVIDER: z.enum(['disabled', 'mock', 'paddleocr']).default('mock'),
    PADDLEOCR_API_URL: z.string().trim().url().optional(),
    PADDLEOCR_API_TOKEN: z.string().trim().min(24).optional(),
    PADDLEOCR_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(5_000)
      .max(900_000)
      .default(600_000),
    STORAGE_PROVIDER: z.enum(['local', 'r2']).default('local'),
    LOCAL_STORAGE_PATH: z.string().trim().min(1).default('.data/documents'),
    R2_ENDPOINT: z.string().trim().url().optional(),
    R2_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
    R2_BUCKET: z.string().trim().min(1).optional(),
    WHATSAPP_PROVIDER: z.enum(['mock', 'uazapi', 'per_client']).default('mock'),
    ENCRYPTION_KEY: z.string().optional(),
    UAZAPI_BASE_URL: z.string().trim().url().optional(),
    UAZAPI_TOKEN: z.string().trim().min(16).optional(),
    UAZAPI_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(10_000),
    SECURITY_ALERTS_ENABLED: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .default('false'),
    DISCORD_ALERT_WEBHOOK_URL: z.string().trim().url().optional(),
  })
  .superRefine((environment, context) => {
    if (
      environment.WHATSAPP_PROVIDER === 'per_client' &&
      Buffer.from(environment.ENCRYPTION_KEY ?? '', 'base64').byteLength !== 32
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENCRYPTION_KEY'],
        message: 'A 32-byte base64 key is required for per-client credentials.',
      });
    if (environment.SECURITY_ALERTS_ENABLED) {
      const webhook = environment.DISCORD_ALERT_WEBHOOK_URL;
      if (
        !webhook ||
        !['discord.com', 'discordapp.com'].includes(
          new URL(webhook).hostname,
        ) ||
        !new URL(webhook).pathname.startsWith('/api/webhooks/')
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DISCORD_ALERT_WEBHOOK_URL'],
          message: 'A Discord webhook URL is required for security alerts.',
        });
      }
    }
    if (environment.OCR_PROVIDER === 'paddleocr') {
      for (const key of ['PADDLEOCR_API_URL', 'PADDLEOCR_API_TOKEN'] as const) {
        if (!environment[key]) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: 'Required when OCR_PROVIDER=paddleocr',
          });
        }
      }
    }
    if (environment.STORAGE_PROVIDER === 'r2') {
      for (const key of [
        'R2_ENDPOINT',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
        'R2_BUCKET',
      ] as const) {
        if (!environment[key]) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: 'Required when STORAGE_PROVIDER=r2',
          });
        }
      }
    }
    if (environment.WHATSAPP_PROVIDER !== 'uazapi') return;
    for (const key of ['UAZAPI_BASE_URL', 'ENCRYPTION_KEY'] as const) {
      if (!environment[key]) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: 'Required when WHATSAPP_PROVIDER=uazapi',
        });
      }
    }
    if (
      environment.ENCRYPTION_KEY &&
      Buffer.from(environment.ENCRYPTION_KEY, 'base64').byteLength !== 32
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENCRYPTION_KEY'],
        message: 'Must be a 32-byte base64 key',
      });
    }
  });

export type WorkerEnvironment = z.infer<typeof workerEnvironmentSchema>;

export function loadWorkerEnvironment(): WorkerEnvironment {
  return parseEnvironment(
    'worker',
    workerEnvironmentSchema,
    Object.fromEntries(
      Object.entries(process.env).filter(
        ([key, value]) =>
          !/^(UAZAPI_|META_)/.test(key) || Boolean(value?.trim()),
      ),
    ),
  );
}
