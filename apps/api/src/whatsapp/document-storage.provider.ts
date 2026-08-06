import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type {
  DocumentStorageProvider,
  StoreDocumentInput,
} from '@pacec/contracts';

function extension(fileName: string | undefined, mimeType: string) {
  const fileExtension = fileName?.match(/\.[a-zA-Z0-9]{1,8}$/)?.[0];
  if (fileExtension) return fileExtension.toLowerCase();
  const known: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
    'audio/mpeg': '.mp3',
    'audio/ogg': '.ogg',
    'audio/mp4': '.m4a',
  };
  return known[mimeType] ?? '';
}

function descriptor(input: StoreDocumentInput) {
  const bytes = Buffer.from(input.bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return {
    bytes,
    sha256,
    storageKey: `${input.organizationId}/${sha256}${extension(
      input.originalFileName,
      input.mimeType,
    )}`,
  };
}

export class LocalDocumentStorageProvider implements DocumentStorageProvider {
  readonly name = 'local';
  private readonly root: string;

  constructor(rootPath: string) {
    this.root = resolve(rootPath);
  }

  async store(input: StoreDocumentInput) {
    const { bytes, sha256, storageKey } = descriptor(input);
    const path = this.resolveKey(storageKey);
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (!this.isAlreadyExists(error)) throw error;
    }
    return { storageKey, sizeBytes: bytes.byteLength, sha256 };
  }

  async read(storageKey: string) {
    return readFile(this.resolveKey(storageKey));
  }

  private resolveKey(storageKey: string) {
    const resolved = resolve(this.root, storageKey);
    if (resolved !== this.root && !resolved.startsWith(`${this.root}${sep}`)) {
      throw new Error('INVALID_STORAGE_KEY');
    }
    return resolved;
  }

  private isAlreadyExists(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'EEXIST'
    );
  }
}

export class R2DocumentStorageProvider implements DocumentStorageProvider {
  readonly name = 'r2';
  private readonly client: S3Client;

  constructor(
    endpoint: string,
    accessKeyId: string,
    secretAccessKey: string,
    private readonly bucket: string,
  ) {
    this.client = new S3Client({
      region: 'auto',
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  async store(input: StoreDocumentInput) {
    const { bytes, sha256, storageKey } = descriptor(input);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
        Body: bytes,
        ContentType: input.mimeType,
        Metadata: {
          organizationId: input.organizationId,
          sha256,
          source: input.source,
        },
      }),
    );
    return { storageKey, sizeBytes: bytes.byteLength, sha256 };
  }

  createTemporaryAccessUrl(storageKey: string, expiresInSeconds: number) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: storageKey }),
      { expiresIn: expiresInSeconds },
    );
  }
}
