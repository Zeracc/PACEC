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
      .max(300_000)
      .default(120_000),
    STORAGE_PROVIDER: z.enum(['local', 'r2']).default('local'),
    LOCAL_STORAGE_PATH: z.string().trim().min(1).default('.data/documents'),
    R2_ENDPOINT: z.string().trim().url().optional(),
    R2_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
    R2_BUCKET: z.string().trim().min(1).optional(),
    WHATSAPP_PROVIDER: z.enum(['mock', 'uazapi']).default('mock'),
    ENCRYPTION_KEY: z.string().optional(),
    UAZAPI_BASE_URL: z.string().trim().url().optional(),
    UAZAPI_TOKEN: z.string().trim().min(16).optional(),
    UAZAPI_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(10_000),
  })
  .superRefine((environment, context) => {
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
  return parseEnvironment('worker', workerEnvironmentSchema);
}
