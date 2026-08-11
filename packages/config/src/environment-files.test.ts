import { unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { hydrateEnvironmentFiles } from './environment-files.js';

describe('environment secret files', () => {
  test('loads a missing secret without overriding an explicit value', () => {
    const path = join(tmpdir(), `pacec-secret-${crypto.randomUUID()}`);
    writeFileSync(path, 'file-secret\n', { mode: 0o600 });
    const environment: Record<string, string | undefined> = {
      API_TOKEN_FILE: path,
      EXISTING: 'environment-secret',
      EXISTING_FILE: path,
    };

    try {
      hydrateEnvironmentFiles(['API_TOKEN', 'EXISTING'], environment);
      expect(environment.API_TOKEN).toBe('file-secret');
      expect(environment.EXISTING).toBe('environment-secret');
    } finally {
      unlinkSync(path);
    }
  });
});
