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
    OCR_PROVIDER: z.enum(['disabled', 'mock']).default('mock'),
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
