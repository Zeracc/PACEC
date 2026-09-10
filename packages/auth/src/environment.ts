import {
  deploymentEnvironmentSchema,
  parseEnvironment,
  z,
} from '@pacec/config';

// Each application still validates its complete environment at bootstrap.
export function loadAuthEnvironment() {
  return parseEnvironment(
    'authentication',
    z.object({
      NODE_ENV: deploymentEnvironmentSchema.default('development'),
      JWT_SECRET: z.string().min(32),
      ACCESS_TOKEN_TTL_SECONDS: z.coerce
        .number()
        .int()
        .min(60)
        .max(3600)
        .default(900),
      REFRESH_TOKEN_TTL_DAYS: z.coerce
        .number()
        .int()
        .min(1)
        .max(90)
        .default(30),
      COOKIE_SECURE: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional(),
    }),
  );
}
