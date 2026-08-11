import { readFileSync } from 'node:fs';

type MutableEnvironment = Record<string, string | undefined>;

/**
 * Implements the conventional SECRET_FILE pattern used by Docker Secrets.
 * Values already present in the environment always take precedence.
 */
export function hydrateEnvironmentFiles(
  keys: readonly string[],
  environment: MutableEnvironment = process.env,
) {
  for (const key of keys) {
    if (environment[key]) continue;
    const path = environment[`${key}_FILE`];
    if (!path) continue;
    const value = readFileSync(path, 'utf8').replace(/[\r\n]+$/, '');
    if (!value) throw new Error(`${key}_FILE points to an empty secret.`);
    environment[key] = value;
  }
  return environment;
}
