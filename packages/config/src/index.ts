import { z } from 'zod';

export { z };

export const deploymentEnvironmentSchema = z.enum([
  'development',
  'staging',
  'production',
]);

export type EnvironmentSource = Record<string, string | undefined>;
type EnvironmentSchema = z.ZodType<Record<string, unknown>>;

const sensitiveKeyPattern =
  /secret|password|token|key|credential|authorization|database_url/i;

/** Replaces sensitive configuration values before they reach a log entry. */
export function redactSecrets(
  values: Record<string, unknown>,
): Record<string, unknown> {
  return redactRecord(values);
}

function redactRecord(
  values: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => {
      if (sensitiveKeyPattern.test(key) && value !== undefined) {
        return [key, '***REDACTED***'];
      }
      if (Array.isArray(value)) {
        return [
          key,
          value.map((item) => (isRecord(item) ? redactRecord(item) : item)),
        ];
      }
      return [key, isRecord(value) ? redactRecord(value) : value];
    }),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Validates a process environment without logging any received values. */
export function parseEnvironment<T extends EnvironmentSchema>(
  application: string,
  schema: T,
  source: EnvironmentSource = process.env,
): z.infer<T> {
  const result = schema.safeParse(source);

  if (result.success) return result.data;

  const issues = result.error.issues
    .map(
      (issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`,
    )
    .join('; ');

  throw new Error(
    `Invalid ${application} environment configuration. ${issues}`,
  );
}
