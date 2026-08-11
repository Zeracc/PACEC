import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

import type { WorkerEnvironment } from './config/env.js';

/** Reads private document bytes for the OCR worker without exposing a public URL. */
export class DocumentReader {
  private readonly root: string;
  private readonly r2?: S3Client;

  constructor(private readonly environment: WorkerEnvironment) {
    this.root = resolve(environment.LOCAL_STORAGE_PATH);
    if (environment.STORAGE_PROVIDER === 'r2') {
      this.r2 = new S3Client({
        region: 'auto',
        endpoint: environment.R2_ENDPOINT,
        credentials: {
          accessKeyId: environment.R2_ACCESS_KEY_ID!,
          secretAccessKey: environment.R2_SECRET_ACCESS_KEY!,
        },
      });
    }
  }

  async read(storageKey: string) {
    if (this.r2) return this.readR2(storageKey);
    return readFile(this.resolveKey(storageKey));
  }

  private async readR2(storageKey: string) {
    const response = await this.r2!.send(
      new GetObjectCommand({
        Bucket: this.environment.R2_BUCKET,
        Key: storageKey,
      }),
    );
    if (!response.Body) throw new Error('OCR_STORAGE_BODY_MISSING');
    return Buffer.from(await response.Body.transformToByteArray());
  }

  private resolveKey(storageKey: string) {
    const path = resolve(this.root, storageKey);
    if (path !== this.root && !path.startsWith(`${this.root}${sep}`)) {
      throw new Error('INVALID_STORAGE_KEY');
    }
    return path;
  }
}
