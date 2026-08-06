import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { LocalDocumentStorageProvider } from './document-storage.provider.js';

const createdDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    createdDirectories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('private local document storage', () => {
  test('stores by hash and reads only keys inside the configured root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pacec-documents-'));
    createdDirectories.push(root);
    const provider = new LocalDocumentStorageProvider(root);
    const stored = await provider.store({
      organizationId: 'organization-id',
      bytes: new TextEncoder().encode('private-content'),
      mimeType: 'application/pdf',
      originalFileName: 'documento.pdf',
      source: 'WHATSAPP',
    });

    expect(stored.storageKey).toMatch(/^organization-id\/[a-f0-9]{64}\.pdf$/);
    expect(stored.sizeBytes).toBe(15);
    expect(
      new TextDecoder().decode(await provider.read(stored.storageKey)),
    ).toBe('private-content');
    expect(provider.read('../outside.txt')).rejects.toThrow(
      'INVALID_STORAGE_KEY',
    );
  });
});
