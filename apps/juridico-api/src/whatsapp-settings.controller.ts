import { createHash } from 'node:crypto';

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { decryptSecret, encryptSecret } from '@pacec/config/secret-crypto';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser, RequirePermissions } from '@pacec/juridico-auth';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/juridico-database';
import { MetaCloudWhatsAppProvider } from '@pacec/whatsapp';
import { z } from 'zod';

const optionalText = (maximum: number) =>
  z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).max(maximum).optional(),
  );

const configuration = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('UAZAPI'),
    externalInstanceId: z.string().min(1).max(255),
    displayName: z.string().min(1).max(255),
    accessToken: z.string().min(1),
    uazapiBaseUrl: z
      .string()
      .url()
      .refine((value) => new URL(value).protocol === 'https:'),
    webhookSecret: z
      .string()
      .min(16)
      .max(512)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional(),
    isActive: z.boolean().default(true),
  }),
  z.object({
    provider: z.literal('META_CLOUD'),
    externalInstanceId: z.string().regex(/^\d+$/),
    displayName: z.string().min(1).max(255),
    accessToken: z.string().min(1),
    metaWabaId: z.string().regex(/^\d+$/),
    metaApiVersion: z.string().regex(/^v\d+\.\d+$/),
    metaJudicialTemplateName: optionalText(512),
    metaJudicialTemplateLanguage: optionalText(35),
    isActive: z.boolean().default(true),
  }),
]);

function encryptionKey() {
  const key = process.env.ENCRYPTION_KEY ?? '';
  if (Buffer.from(key, 'base64').byteLength !== 32)
    throw new BadRequestException('Encryption key is not configured.');
  return key;
}

@Controller('whatsapp-instances')
export class JudicialWhatsAppSettingsController {
  @Get()
  @RequirePermissions('settings:read')
  async list(@CurrentUser() user: AuthenticatedUser) {
    const instances = await createRepositories(
      getPrismaClient(),
    ).whatsappInstances.list({ organizationId: user.organizationId });
    return instances.map((instance) => {
      const sanitized = { ...instance };
      sanitized.accessTokenEncrypted = null;
      sanitized.webhookSecretHash = null;
      return sanitized;
    });
  }

  @Post()
  @RequirePermissions('settings:manage')
  async configure(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    const parsed = configuration.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException('Invalid WhatsApp provider configuration.');
    const accessTokenEncrypted = encryptSecret(
      parsed.data.accessToken,
      encryptionKey(),
    );
    const webhookSecretHash =
      parsed.data.provider === 'UAZAPI' && parsed.data.webhookSecret
        ? createHash('sha256').update(parsed.data.webhookSecret).digest('hex')
        : undefined;
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const existing = await repositories.whatsappInstances.findByExternalId(
        scope,
        parsed.data.provider,
        parsed.data.externalInstanceId,
      );
      if (parsed.data.provider === 'UAZAPI' && !existing && !webhookSecretHash)
        throw new BadRequestException(
          'Webhook secret is required for a new UAZAPI instance.',
        );
      const providerData =
        parsed.data.provider === 'META_CLOUD'
          ? {
              metaWabaId: parsed.data.metaWabaId,
              metaApiVersion: parsed.data.metaApiVersion,
              metaJudicialTemplateName: parsed.data.metaJudicialTemplateName,
              metaJudicialTemplateLanguage:
                parsed.data.metaJudicialTemplateLanguage,
            }
          : { uazapiBaseUrl: parsed.data.uazapiBaseUrl };
      const instance = await repositories.whatsappInstances.upsert(scope, {
        provider: parsed.data.provider,
        externalInstanceId: parsed.data.externalInstanceId,
        displayName: parsed.data.displayName,
        accessTokenEncrypted,
        webhookSecretHash,
        isActive: parsed.data.isActive,
        ...providerData,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        action: 'WHATSAPP_PROVIDER_CONFIGURED',
        entityType: 'WhatsAppInstance',
        entityId: instance.id,
        after: {
          provider: instance.provider,
          externalInstanceId: instance.externalInstanceId,
        },
      });
      return {
        id: instance.id,
        provider: instance.provider,
        externalInstanceId: instance.externalInstanceId,
        displayName: instance.displayName,
        isActive: instance.isActive,
      };
    });
  }

  @Get(':id/templates')
  @RequirePermissions('settings:read')
  async templates(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    const instance = await createRepositories(
      getPrismaClient(),
    ).whatsappInstances.findById({ organizationId: user.organizationId }, id);
    if (!instance) throw new NotFoundException('WhatsApp instance not found.');
    if (
      instance.provider !== 'META_CLOUD' ||
      !instance.accessTokenEncrypted ||
      !instance.metaWabaId ||
      !instance.metaApiVersion
    )
      throw new BadRequestException('Meta Cloud configuration required.');
    return new MetaCloudWhatsAppProvider({
      phoneNumberId: instance.externalInstanceId,
      accessToken: decryptSecret(
        instance.accessTokenEncrypted,
        encryptionKey(),
      ),
      apiVersion: instance.metaApiVersion,
    }).listTemplates(instance.metaWabaId);
  }
}
