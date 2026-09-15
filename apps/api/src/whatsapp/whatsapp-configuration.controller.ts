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
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { MetaCloudWhatsAppProvider } from '@pacec/whatsapp';
import { z } from 'zod';

import { CurrentUser, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { loadApiEnvironment } from '../config/env.js';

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
    metaJudicialTemplateName: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(1).max(512).optional(),
    ),
    metaJudicialTemplateLanguage: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(2).max(35).optional(),
    ),
    isActive: z.boolean().default(true),
  }),
]);

@Controller('whatsapp-instances')
export class WhatsAppConfigurationController {
  @Post()
  @RequirePermissions('settings:manage')
  async configure(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    const parsed = configuration.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException('Invalid WhatsApp provider configuration.');
    const { accessToken } = parsed.data;
    const accessTokenEncrypted = encryptSecret(
      accessToken,
      loadApiEnvironment().ENCRYPTION_KEY ?? '',
    );
    const instanceData =
      parsed.data.provider === 'UAZAPI'
        ? {
            provider: parsed.data.provider,
            externalInstanceId: parsed.data.externalInstanceId,
            displayName: parsed.data.displayName,
            uazapiBaseUrl: parsed.data.uazapiBaseUrl,
            isActive: parsed.data.isActive,
          }
        : {
            provider: parsed.data.provider,
            externalInstanceId: parsed.data.externalInstanceId,
            displayName: parsed.data.displayName,
            metaWabaId: parsed.data.metaWabaId,
            metaApiVersion: parsed.data.metaApiVersion,
            metaJudicialTemplateName: parsed.data.metaJudicialTemplateName,
            metaJudicialTemplateLanguage:
              parsed.data.metaJudicialTemplateLanguage,
            isActive: parsed.data.isActive,
          };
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
      const instance = await repositories.whatsappInstances.upsert(scope, {
        ...instanceData,
        accessTokenEncrypted,
        webhookSecretHash,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        action: 'WHATSAPP_PROVIDER_CONFIGURED',
        entityType: 'WhatsAppInstance',
        entityId: instance.id,
        after: {
          provider: instance.provider,
          externalInstanceId: instance.externalInstanceId,
          hasPerClientWebhookSecret: Boolean(instance.webhookSecretHash),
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
  @RequirePermissions('conversations:read')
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
    const provider = new MetaCloudWhatsAppProvider({
      phoneNumberId: instance.externalInstanceId,
      accessToken: decryptSecret(
        instance.accessTokenEncrypted,
        loadApiEnvironment().ENCRYPTION_KEY ?? '',
      ),
      apiVersion: instance.metaApiVersion,
    });
    return provider.listTemplates(instance.metaWabaId);
  }
}
