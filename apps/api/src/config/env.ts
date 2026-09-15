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
    ENABLE_API_DOCS: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .default('false'),
    CORS_ORIGINS: z.string().default('http://localhost:3000'),
    REQUEST_BODY_LIMIT: z
      .string()
      .regex(/^\d+(kb|mb)$/i)
      .default('1mb'),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
    LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .default(15 * 60_000),
    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
    REDIS_URL: z.string().trim().url().optional(),
    CSRF_ORIGIN_CHECK: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .default('false'),
    TRUST_PROXY: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .default('false'),
    ENCRYPTION_KEY: z.string().optional(),
    CALENDAR_PROVIDER: z.enum(['local']).default('local'),
    CALENDAR_MEETING_URL: z.string().trim().url().optional(),
    CALENDAR_MEETING_LOCATION: z.string().trim().max(500).optional(),
    PUBLIC_APP_URL: z.string().trim().url().default('http://localhost:3000'),
    ONBOARDING_TOKEN_TTL_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(720)
      .default(168),
    PAYMENT_PROVIDER: z.enum(['mock']).default('mock'),
    PAYMENT_DUE_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    MOCK_PAYMENT_WEBHOOK_SECRET: z
      .string()
      .min(16)
      .default('local-mock-payment-webhook-secret'),
    WHATSAPP_PROVIDER: z.enum(['mock', 'uazapi', 'per_client']).default('mock'),
    MOCK_WHATSAPP_WEBHOOK_SECRET: z
      .string()
      .min(16)
      .default('local-mock-webhook-secret'),
    META_APP_SECRET: z.string().min(16).optional(),
    META_WEBHOOK_VERIFY_TOKEN: z.string().min(16).optional(),
    UAZAPI_BASE_URL: z.string().trim().url().optional(),
    UAZAPI_TOKEN: z.string().trim().min(16).optional(),
    UAZAPI_INSTANCE_ID: z.string().trim().min(1).max(255).optional(),
    UAZAPI_WEBHOOK_SECRET: z
      .string()
      .trim()
      .min(16)
      .regex(/^[A-Za-z0-9_-]+$/, 'Must be URL-safe.')
      .optional(),
    // The common Uazapi webhook does not send HMAC signatures. Treat an empty
    // env value as unset; validate a minimum length only when HMAC is enabled.
    UAZAPI_WEBHOOK_HMAC_SECRET: z.preprocess(
      (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
      z.string().trim().min(32).optional(),
    ),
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
    MALWARE_SCAN_PROVIDER: z.enum(['disabled', 'clamav']).default('disabled'),
    CLAMAV_HOST: z.string().trim().min(1).optional(),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
    CLAMAV_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(15_000),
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
      environment.MALWARE_SCAN_PROVIDER === 'clamav' &&
      !environment.CLAMAV_HOST
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CLAMAV_HOST'],
        message: 'Required when MALWARE_SCAN_PROVIDER=clamav',
      });
    }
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
    if (environment.NODE_ENV === 'production') {
      if (environment.COOKIE_SECURE !== true) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['COOKIE_SECURE'],
          message: 'COOKIE_SECURE=true is required in production.',
        });
      }
      if (!environment.TRUST_PROXY) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['TRUST_PROXY'],
          message: 'TRUST_PROXY=true is required in production.',
        });
      }
      if (
        !environment.PUBLIC_APP_URL.startsWith('https://') ||
        environment.CORS_ORIGINS.split(',').some(
          (origin) => !origin.trim().startsWith('https://'),
        )
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGINS'],
          message:
            'HTTPS PUBLIC_APP_URL and HTTPS-only CORS_ORIGINS are required in production.',
        });
      }
      if (environment.ENABLE_API_DOCS) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ENABLE_API_DOCS'],
          message: 'API documentation must be disabled in production.',
        });
      }
      if (environment.STORAGE_PROVIDER !== 'r2') {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['STORAGE_PROVIDER'],
          message: 'STORAGE_PROVIDER=r2 is required in production.',
        });
      }
      for (const [path, valid, message] of [
        [
          'REDIS_URL',
          Boolean(environment.REDIS_URL),
          'REDIS_URL is required in production.',
        ],
        [
          'CSRF_ORIGIN_CHECK',
          environment.CSRF_ORIGIN_CHECK,
          'CSRF_ORIGIN_CHECK=true is required in production.',
        ],
        [
          'MALWARE_SCAN_PROVIDER',
          environment.MALWARE_SCAN_PROVIDER === 'clamav',
          'ClamAV malware scanning is required in production.',
        ],
        [
          'SECURITY_ALERTS_ENABLED',
          environment.SECURITY_ALERTS_ENABLED,
          'Discord security alerts are required in production.',
        ],
      ] as const) {
        if (valid) continue;
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [path],
          message,
        });
      }
    }
  });

export type ApiEnvironment = z.infer<typeof apiEnvironmentSchema>;

export function loadApiEnvironment(): ApiEnvironment {
  return parseEnvironment(
    'API',
    apiEnvironmentSchema,
    Object.fromEntries(
      Object.entries(process.env).filter(
        ([key, value]) =>
          !/^(UAZAPI_|META_)/.test(key) || Boolean(value?.trim()),
      ),
    ),
  );
}
