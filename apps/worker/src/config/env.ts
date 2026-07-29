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
    WHATSAPP_PROVIDER: z.enum(['mock', 'uazapi']).default('mock'),
    UAZAPI_BASE_URL: z.string().url().optional(),
    UAZAPI_TOKEN: z.string().min(16).optional(),
    UAZAPI_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(10_000),
  })
  .superRefine((environment, context) => {
    if (environment.WHATSAPP_PROVIDER !== 'uazapi') return;
    for (const key of ['UAZAPI_BASE_URL', 'UAZAPI_TOKEN'] as const) {
      if (!environment[key]) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: 'Required when WHATSAPP_PROVIDER=uazapi',
        });
      }
    }
  });

export type WorkerEnvironment = z.infer<typeof workerEnvironmentSchema>;

export function loadWorkerEnvironment(): WorkerEnvironment {
  return parseEnvironment('worker', workerEnvironmentSchema);
}
