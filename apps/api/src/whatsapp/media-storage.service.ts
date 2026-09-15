import { Inject, Injectable } from '@nestjs/common';
import { decryptSecret } from '@pacec/config/secret-crypto';
import type {
  DocumentStorageProvider,
  WhatsAppProvider,
} from '@pacec/contracts';
import { createRepositories, getPrismaClient } from '@pacec/database';
import { logger } from '@pacec/logger';
import {
  MetaCloudWhatsAppProvider,
  UazapiHttpClient,
  UazapiWhatsAppProvider,
} from '@pacec/whatsapp';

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
  'audio/aac',
  'audio/amr',
  'video/mp4',
  'video/3gpp',
]);

export function matchesDocumentSignature(bytes: Uint8Array, mimeType: string) {
  const head = Buffer.from(bytes.subarray(0, 8));
  if (mimeType === 'application/pdf') {
    return head.subarray(0, 5).toString() === '%PDF-';
  }
  if (mimeType === 'image/jpeg') {
    return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return head.equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  }
  return false;
}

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
    whatsappInstanceId?: string;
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
      const instance = input.whatsappInstanceId
        ? await createRepositories(
            getPrismaClient(),
          ).whatsappInstances.findById(scope, input.whatsappInstanceId)
        : null;
      if (input.whatsappInstanceId && !instance?.isActive)
        throw new Error('WHATSAPP_INSTANCE_UNAVAILABLE');
      let provider = this.provider;
      let meta: MetaCloudWhatsAppProvider | undefined;
      if (instance && this.environment.WHATSAPP_PROVIDER !== 'mock') {
        const token = instance.accessTokenEncrypted
          ? decryptSecret(
              instance.accessTokenEncrypted,
              this.environment.ENCRYPTION_KEY ?? '',
            )
          : instance.provider === 'UAZAPI' &&
              this.environment.WHATSAPP_PROVIDER === 'uazapi'
            ? this.environment.UAZAPI_TOKEN
            : undefined;
        if (!token) throw new Error('WHATSAPP_CREDENTIALS_UNAVAILABLE');
        if (instance.provider === 'META_CLOUD') {
          meta = new MetaCloudWhatsAppProvider({
            phoneNumberId: instance.externalInstanceId,
            accessToken: token,
            apiVersion: instance.metaApiVersion ?? '',
          });
        } else if (instance.provider === 'UAZAPI') {
          provider = new UazapiWhatsAppProvider(
            new UazapiHttpClient({
              baseUrl: this.environment.UAZAPI_BASE_URL ?? '',
              token,
              timeoutMs: this.environment.UAZAPI_TIMEOUT_MS,
              maxRetries: this.environment.UAZAPI_MAX_RETRIES,
            }),
            { instanceId: instance.externalInstanceId, webhookSecret: '' },
          );
        } else throw new Error('UNSUPPORTED_PROVIDER');
      }
      const media = meta
        ? undefined
        : input.sourceUrl
          ? {
              url: input.sourceUrl,
              mimeType: input.mimeType,
              fileName: input.fileName,
            }
          : await provider.getMedia({
              organizationId: input.organizationId,
              mediaId: input.providerMediaId,
            });
      const bytes = meta
        ? await meta.downloadMedia(
            {
              organizationId: input.organizationId,
              mediaId: input.providerMediaId,
            },
            this.environment.MEDIA_MAX_SIZE_BYTES,
          )
        : await this.download(media!.url);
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

  async storePortalUpload(input: {
    organizationId: string;
    bytes: Uint8Array;
    mimeType: string;
    fileName: string;
  }) {
    if (
      !['application/pdf', 'image/jpeg', 'image/png'].includes(input.mimeType)
    ) {
      throw new Error('UNSUPPORTED_MEDIA_TYPE');
    }
    if (!input.bytes.byteLength) throw new Error('EMPTY_MEDIA');
    if (input.bytes.byteLength > this.environment.MEDIA_MAX_SIZE_BYTES) {
      throw new Error('MEDIA_TOO_LARGE');
    }
    if (!matchesDocumentSignature(input.bytes, input.mimeType)) {
      throw new Error('MEDIA_SIGNATURE_MISMATCH');
    }
    await this.malwareScanner.assertClean(input.bytes);
    return this.storage.store({
      organizationId: input.organizationId,
      bytes: input.bytes,
      mimeType: input.mimeType,
      originalFileName: input.fileName,
      source: 'PANEL',
    });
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
