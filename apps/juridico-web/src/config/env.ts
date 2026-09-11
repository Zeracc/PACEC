import {
  deploymentEnvironmentSchema,
  parseEnvironment,
  z,
} from '@pacec/config';

const webEnvironmentSchema = z.object({
  NODE_ENV: deploymentEnvironmentSchema.default('development'),
  NEXT_PUBLIC_JURIDICO_API_URL: z
    .string()
    .min(1)
    .refine(
      (value) =>
        /^\/(?!\/)/.test(value) || z.string().url().safeParse(value).success,
      'Must be an absolute URL or a same-origin path such as /api',
    ),
});

export type WebEnvironment = z.infer<typeof webEnvironmentSchema>;

export function loadWebEnvironment(): WebEnvironment {
  return parseEnvironment('juridico-web', webEnvironmentSchema, {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_JURIDICO_API_URL: process.env.NEXT_PUBLIC_JURIDICO_API_URL,
  });
}
