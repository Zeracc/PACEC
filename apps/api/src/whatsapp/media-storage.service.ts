import { Inject, Injectable } from '@nestjs/common';
import type {
  DocumentStorageProvider,
  WhatsAppProvider,
} from '@pacec/contracts';
import { createRepositories, getPrismaClient } from '@pacec/database';
import { logger } from '@pacec/logger';

import { loadApiEnvironment } from '../config/env.js';
import { SecurityNotifier } from '../platform/security-notifier.js';
import {
  LocalDocumentStorageProvider,
  R2DocumentStorageProvider,
} from './document-storage.provider.js';
import {
  MalwareScanError,
  MalwareScannerService,
} from './malware-scanner.service.js';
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
  private readonly storage: DocumentStorageProvider =
    this.environment.STORAGE_PROVIDER === 'r2'
      ? new R2DocumentStorageProvider(
          this.environment.R2_ENDPOINT!,
          this.environment.R2_ACCESS_KEY_ID!,
          this.environment.R2_SECRET_ACCESS_KEY!,
          this.environment.R2_BUCKET!,
        )
      : new LocalDocumentStorageProvider(this.environment.LOCAL_STORAGE_PATH);

  constructor(
    @Inject(WHATSAPP_PROVIDER)
    private readonly provider: WhatsAppProvider,
    private readonly malwareScanner: MalwareScannerService,
    private readonly securityNotifier: SecurityNotifier,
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
            url: input.sourceUrl,
            mimeType: input.mimeType,
            fileName: input.fileName,
          }
        : await this.provider.getMedia({
            organizationId: input.organizationId,
            mediaId: input.providerMediaId,
          });
      const bytes = await this.download(media.url);
      await this.malwareScanner.assertClean(bytes);
      const stored = await this.storage.store({
        organizationId: input.organizationId,
        bytes,
        mimeType: input.mimeType,
        originalFileName: input.fileName,
        source: 'WHATSAPP',
      });
      await repository.update(scope, input.messageMediaId, {
        url: null,
        storageKey: stored.storageKey,
        status: 'AVAILABLE',
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
        errorCode: null,
      });
      return stored;
    } catch (error) {
      const errorCode =
        error instanceof Error ? error.message : 'MEDIA_STORAGE_FAILED';
      await repository.update(scope, input.messageMediaId, {
        status:
          error instanceof MalwareScanError &&
          error.code === 'MEDIA_MALWARE_DETECTED'
            ? 'QUARANTINED'
            : 'FAILED',
        errorCode,
      });
      logger.error('media.storage.failed', {
        organizationId: input.organizationId,
        messageMediaId: input.messageMediaId,
        provider: this.storage.name,
        errorCode,
      });
      if (error instanceof MalwareScanError) {
        await this.securityNotifier.alert('security.media.quarantined', {
          organizationId: input.organizationId,
          messageMediaId: input.messageMediaId,
          reason: error.code,
        });
      }
      throw error;
    }
  }

  async access(media: { storageKey: string | null }) {
    if (!media.storageKey) return null;
    if (this.storage.read) {
      return {
        kind: 'bytes' as const,
        bytes: await this.storage.read(media.storageKey),
      };
    }
    if (this.storage.createTemporaryAccessUrl) {
      return {
        kind: 'redirect' as const,
        url: await this.storage.createTemporaryAccessUrl(media.storageKey, 300),
      };
    }
    return null;
  }

  private async download(url: string) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || this.isPrivateHost(parsed.hostname)) {
      throw new Error('INVALID_MEDIA_URL');
    }
    const response = await fetch(parsed, {
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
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

  private isPrivateHost(hostname: string) {
    const normalized = hostname.toLowerCase();
    if (
      normalized === 'localhost' ||
      normalized === '::1' ||
      normalized.endsWith('.local') ||
      normalized.startsWith('127.') ||
      normalized.startsWith('10.') ||
      normalized.startsWith('192.168.')
    ) {
      return true;
    }
    const match = normalized.match(/^172\.(\d+)\./);
    return Boolean(match && Number(match[1]) >= 16 && Number(match[1]) <= 31);
  }
}
