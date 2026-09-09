import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import type { WorkerEnvironment } from './config/env.js';
import { DocumentReader } from './document-reader.js';

const createdDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    createdDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function localReader() {
  const root = await mkdtemp(join(tmpdir(), 'pacec-ocr-reader-'));
  createdDirectories.push(root);
  const environment = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://pacec:pacec@localhost:5432/pacec',
    WORKER_POLL_INTERVAL_MS: 30_000,
    OCR_PROVIDER: 'mock',
    PADDLEOCR_TIMEOUT_MS: 600_000,
    STORAGE_PROVIDER: 'local',
    LOCAL_STORAGE_PATH: root,
    WHATSAPP_PROVIDER: 'mock',
    UAZAPI_TIMEOUT_MS: 10_000,
    SECURITY_ALERTS_ENABLED: false,
  } satisfies WorkerEnvironment;
  return { root, reader: new DocumentReader(environment) };
}

describe('OCR document reader', () => {
  test('reads a private local document', async () => {
    const { root, reader } = await localReader();
    await writeFile(join(root, 'document.bin'), 'private-document');

    expect(await reader.read('document.bin')).toEqual(
      Buffer.from('private-document'),
    );
  });

  test('classifies a missing storage object as retryable', async () => {
    const { reader } = await localReader();

    await expect(reader.read('missing.bin')).rejects.toMatchObject({
      code: 'OCR_STORAGE_UNAVAILABLE',
      retryable: true,
    });
  });

  test('rejects path traversal without retrying', async () => {
    const { reader } = await localReader();

    await expect(reader.read('../outside.bin')).rejects.toMatchObject({
      code: 'OCR_INVALID_STORAGE_KEY',
      retryable: false,
    });
  });
});
