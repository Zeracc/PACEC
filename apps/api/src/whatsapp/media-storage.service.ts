import { createHash } from 'node:crypto';

import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import type { WhatsAppProvider } from '@pacec/contracts';
import { createRepositories, getPrismaClient } from '@pacec/database';
import { logger } from '@pacec/logger';

import { loadApiEnvironment } from '../config/env.js';
import { WHATSAPP_PROVIDER } from './whatsapp.tokens.js';

const allowedMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'audio/mpeg',
  'audio/ogg',
  'audio/mp4',
]);

@Injectable()
export class MediaStorageService {
  private readonly environment = loadApiEnvironment();
  private readonly client =
    this.environment.STORAGE_PROVIDER === 'r2'
      ? new S3Client({
          region: 'auto',
          endpoint: this.environment.R2_ENDPOINT,
          credentials: {
            accessKeyId: this.environment.R2_ACCESS_KEY_ID ?? '',
            secretAccessKey: this.environment.R2_SECRET_ACCESS_KEY ?? '',
          },
        })
      : null;

  constructor(
    @Inject(WHATSAPP_PROVIDER)
    private readonly provider: WhatsAppProvider,
  ) {}

  async ingest(input: {
    organizationId: string;
    messageMediaId: string;
    providerMediaId: string;
    sourceUrl?: string;
    mimeType: string;
    fileName?: string;
    declaredSize?: number;
  }) {
    const scope = { organizationId: input.organizationId };
    const repository = createRepositories(getPrismaClient()).messageMedia;
    try {
      if (!allowedMimeTypes.has(input.mimeType)) {
        throw new Error('UNSUPPORTED_MEDIA_TYPE');
      }
      if (
        input.declaredSize &&
        input.declaredSize > this.environment.MEDIA_MAX_SIZE_BYTES
      ) {
        throw new Error('MEDIA_TOO_LARGE');
      }
      const media = input.sourceUrl
        ? {
            mediaId: input.providerMediaId,
            url: input.sourceUrl,
            mimeType: input.mimeType,
            fileName: input.fileName,
          }
        : await this.provider.getMedia({
            organizationId: input.organizationId,
            mediaId: input.providerMediaId,
          });

      if (!this.client) {
        await repository.update(scope, input.messageMediaId, {
          url: media.url,
          status: 'AVAILABLE',
          errorCode: null,
        });
        return;
      }

      const bytes = await this.download(media.url);
      const extension = this.extension(input.fileName, input.mimeType);
      const digest = createHash('sha256').update(bytes).digest('hex');
      const storageKey = `${input.organizationId}/${digest}${extension}`;
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.environment.R2_BUCKET,
          Key: storageKey,
          Body: bytes,
          ContentType: input.mimeType,
          Metadata: {
            organizationId: input.organizationId,
            providerMediaId: input.providerMediaId,
          },
        }),
      );
      await repository.update(scope, input.messageMediaId, {
        url: null,
        storageKey,
        status: 'AVAILABLE',
        sizeBytes: bytes.byteLength,
        errorCode: null,
      });
    } catch (error) {
      const errorCode =
        error instanceof Error ? error.message : 'MEDIA_STORAGE_FAILED';
      await repository.update(scope, input.messageMediaId, {
        status: 'FAILED',
        errorCode,
      });
      logger.error('media.storage.failed', {
        organizationId: input.organizationId,
        messageMediaId: input.messageMediaId,
        provider: this.environment.WHATSAPP_PROVIDER,
        errorCode,
      });
    }
  }

  async accessUrl(media: { storageKey: string | null; url: string | null }) {
    if (media.storageKey && this.client) {
      return getSignedUrl(
        this.client,
        new GetObjectCommand({
          Bucket: this.environment.R2_BUCKET,
          Key: media.storageKey,
        }),
        { expiresIn: 300 },
      );
    }
    return media.url;
  }

  private async download(url: string) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw new Error('INVALID_MEDIA_URL');
    const response = await fetch(parsed, {
      signal: AbortSignal.timeout(15_000),
      redirect: 'follow',
    });
    if (!response.ok || !response.body) {
      throw new Error(`MEDIA_DOWNLOAD_${response.status}`);
    }
    const declaredLength = Number(response.headers.get('content-length') ?? 0);
    if (declaredLength > this.environment.MEDIA_MAX_SIZE_BYTES) {
      throw new Error('MEDIA_TOO_LARGE');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > this.environment.MEDIA_MAX_SIZE_BYTES) {
        await reader.cancel();
        throw new Error('MEDIA_TOO_LARGE');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }

  private extension(fileName: string | undefined, mimeType: string) {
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
}
