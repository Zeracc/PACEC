import {
  deploymentEnvironmentSchema,
  parseEnvironment,
  z,
} from '@pacec/config';

const apiEnvironmentSchema = z
  .object({
    NODE_ENV: deploymentEnvironmentSchema.default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    DATABASE_URL: z.string().url(),
    JWT_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(3600)
      .default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    CORS_ORIGINS: z.string().default('http://localhost:3000'),
    REQUEST_BODY_LIMIT: z
      .string()
      .regex(/^\d+(kb|mb)$/i)
      .default('1mb'),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
    TRUST_PROXY: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .default('false'),
    ENCRYPTION_KEY: z.string().optional(),
    CALENDAR_PROVIDER: z.enum(['local']).default('local'),
    CALENDAR_MEETING_URL: z.string().trim().url().optional(),
    CALENDAR_MEETING_LOCATION: z.string().trim().max(500).optional(),
    PUBLIC_APP_URL: z.string().trim().url().default('http://localhost:3000'),
    PAYMENT_PROVIDER: z.enum(['mock']).default('mock'),
    PAYMENT_DUE_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    MOCK_PAYMENT_WEBHOOK_SECRET: z
      .string()
      .min(16)
      .default('local-mock-payment-webhook-secret'),
    WHATSAPP_PROVIDER: z.enum(['mock', 'uazapi']).default('mock'),
    MOCK_WHATSAPP_WEBHOOK_SECRET: z
      .string()
      .min(16)
      .default('local-mock-webhook-secret'),
    UAZAPI_BASE_URL: z.string().trim().url().optional(),
    UAZAPI_TOKEN: z.string().trim().min(16).optional(),
    UAZAPI_INSTANCE_ID: z.string().trim().min(1).max(255).optional(),
    UAZAPI_WEBHOOK_SECRET: z
      .string()
      .trim()
      .min(16)
      .regex(/^[A-Za-z0-9_-]+$/, 'Must be URL-safe.')
      .optional(),
    UAZAPI_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(10_000),
    UAZAPI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
    STORAGE_PROVIDER: z.enum(['local', 'r2']).default('local'),
    LOCAL_STORAGE_PATH: z.string().trim().min(1).default('.data/documents'),
    R2_ENDPOINT: z.string().url().optional(),
    R2_ACCESS_KEY_ID: z.string().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    R2_BUCKET: z.string().min(1).optional(),
    MEDIA_MAX_SIZE_BYTES: z.coerce
      .number()
      .int()
      .min(1_024)
      .max(25 * 1_024 * 1_024)
      .default(10 * 1_024 * 1_024),
  })
  .superRefine((environment, context) => {
    if (environment.WHATSAPP_PROVIDER === 'uazapi') {
      for (const variable of [
        'UAZAPI_BASE_URL',
        'UAZAPI_TOKEN',
        'UAZAPI_INSTANCE_ID',
        'UAZAPI_WEBHOOK_SECRET',
      ] as const) {
        if (environment[variable]) continue;
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [variable],
          message: 'Required when WHATSAPP_PROVIDER=uazapi',
        });
      }
    }
    if (environment.STORAGE_PROVIDER === 'r2') {
      for (const variable of [
        'R2_ENDPOINT',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
        'R2_BUCKET',
      ] as const) {
        if (environment[variable]) continue;
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [variable],
          message: 'Required when STORAGE_PROVIDER=r2',
        });
      }
    }
    if (
      environment.NODE_ENV === 'production' &&
      (!environment.ENCRYPTION_KEY ||
        Buffer.from(environment.ENCRYPTION_KEY, 'base64').byteLength !== 32)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENCRYPTION_KEY'],
        message: 'A 32-byte base64 key is required in production.',
      });
    }
  });

export type ApiEnvironment = z.infer<typeof apiEnvironmentSchema>;

export function loadApiEnvironment(): ApiEnvironment {
  return parseEnvironment('API', apiEnvironmentSchema);
}
