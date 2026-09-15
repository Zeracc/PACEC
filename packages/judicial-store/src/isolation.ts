import { existsSync, readFileSync } from 'node:fs';

type Environment = Record<string, string | undefined>;

const contabilEnvironmentFile = new URL('../../../.env', import.meta.url);

export function parseEnvironmentFile(content: string): Environment {
  const environment: Environment = {};
  for (const line of content.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(
      line,
    );
    if (!match) continue;
    const value = match[2].trim();
    environment[match[1]] = /^(["']).*\1$/.test(value)
      ? value.slice(1, -1)
      : value;
  }
  return environment;
}

/** Server, port and database name, without credentials; safe to print. */
export function describeDatabaseTarget(url: string) {
  try {
    const parsed = new URL(url);
    const host = ['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'].includes(
      parsed.hostname,
    )
      ? 'localhost'
      : parsed.hostname.toLowerCase();
    return `${host}:${parsed.port || '5432'}/${decodeURIComponent(parsed.pathname.slice(1))}`;
  } catch {
    return 'invalid-url';
  }
}

// Contábil and Jurídico are separate deployments (docs/deployment-separation.md, guardrails.md 3.1).
export function findJudicialIsolationViolations(
  juridico: Environment,
  contabil: Environment,
) {
  const violations: string[] = [];
  const target = juridico.JURIDICO_DATABASE_URL;
  if (
    target &&
    [contabil.DATABASE_URL, contabil.TEST_DATABASE_URL].some(
      (url) =>
        url && describeDatabaseTarget(url) === describeDatabaseTarget(target),
    )
  )
    violations.push('DATABASE');
  for (const [judicialKey, contabilKey] of [
    ['ENCRYPTION_KEY', 'ENCRYPTION_KEY'],
    ['JURIDICO_JWT_SECRET', 'JWT_SECRET'],
    ['META_WEBHOOK_VERIFY_TOKEN', 'META_WEBHOOK_VERIFY_TOKEN'],
  ] as const)
    if (
      juridico[judicialKey] &&
      juridico[judicialKey] === contabil[contabilKey]
    )
      violations.push(judicialKey);
  return violations;
}

export function configureJudicialDatabase(
  environment: Environment = process.env,
  contabilFile: URL | string = contabilEnvironmentFile,
) {
  const url = environment.JURIDICO_DATABASE_URL;
  if (!url) throw new Error('JURIDICO_DATABASE_URL_REQUIRED');
  // A different DATABASE_URL means the Contábil .env was loaded into this runtime.
  if (environment.DATABASE_URL && environment.DATABASE_URL !== url)
    throw new Error('DATABASE_URL_MUST_MATCH_JURIDICO_DATABASE_URL');
  if (existsSync(contabilFile)) {
    const violations = findJudicialIsolationViolations(
      environment,
      parseEnvironmentFile(readFileSync(contabilFile, 'utf8')),
    );
    if (violations.length)
      throw new Error(
        `JURIDICO_MUST_NOT_SHARE_CONTABIL: ${violations.join(', ')}`,
      );
  }
  environment.DATABASE_URL = url;
  return url;
}
