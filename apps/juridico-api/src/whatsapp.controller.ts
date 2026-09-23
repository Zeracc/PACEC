import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JudicialMessagingStore, JudicialStore } from '@pacec/judicial-store';
import {
  acceptJudicialMetaEvent,
  acceptJudicialWebhook,
  type JudicialMetaConfig,
  loadJudicialWhatsAppEnvironment,
  resolveJudicialWhatsApp,
} from '@pacec/judicial-whatsapp';
import { Public } from '@pacec/juridico-auth';
import { normalizeMetaWebhooks, verifyMetaWebhook } from '@pacec/whatsapp';
import type { Request } from 'express';

@ApiTags('WhatsApp jurídico')
@Controller('webhooks/juridico/uazapi')
export class JudicialWhatsAppController {
  private readonly environment = loadJudicialWhatsAppEnvironment();
  private readonly messaging: JudicialMessagingStore;
  constructor(private readonly store: JudicialStore) {
    this.messaging = new JudicialMessagingStore(store);
  }
  @Public()
  @Post(':instance/:secret')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Recebe mensagem Uazapi da instância jurídica configurada',
  })
  @ApiParam({
    name: 'instance',
    description: 'Instância jurídica configurada no servidor',
  })
  @ApiParam({
    name: 'secret',
    description: 'Segredo exclusivo do webhook jurídico',
  })
  @ApiBody({ schema: { type: 'object', additionalProperties: true } })
  @ApiResponse({ status: 202, description: 'Evento persistido ou ignorado' })
  @ApiResponse({ status: 401, description: 'Instância ou assinatura inválida' })
  @ApiResponse({ status: 503, description: 'Integração desativada' })
  async receive(
    @Param('instance') instance: string,
    @Param('secret') secret: string,
    @Body() payload: unknown,
    @Req() request: Request & { rawBody?: Buffer },
    @Headers('x-hub-signature-256') signature?: string,
  ) {
    if (!this.environment)
      throw new ServiceUnavailableException('Integração desativada.');
    try {
      const record = await this.store.findActiveWhatsAppInstance(
        'UAZAPI',
        instance,
      );
      if (!record) throw new Error('JUDICIAL_WEBHOOK_UNAUTHORIZED');
      const config = resolveJudicialWhatsApp(this.environment, record);
      if (config.providerKind !== 'UAZAPI')
        throw new Error('JUDICIAL_WEBHOOK_UNAUTHORIZED');
      return await acceptJudicialWebhook(config, this.messaging, {
        instance,
        secret,
        payload,
        signature,
        rawBody: request.rawBody,
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === 'JUDICIAL_WEBHOOK_UNAUTHORIZED'
      )
        throw new UnauthorizedException();
      if (error instanceof Error && error.name === 'UazapiError')
        throw new BadRequestException('Evento inválido.');
      throw error;
    }
  }
}

@ApiTags('WhatsApp jurídico')
@Controller('webhooks/juridico/meta')
export class JudicialMetaWhatsAppController {
  private readonly logger = new Logger(JudicialMetaWhatsAppController.name);
  private readonly environment = loadJudicialWhatsAppEnvironment();
  private readonly messaging: JudicialMessagingStore;

  constructor(private readonly store: JudicialStore) {
    this.messaging = new JudicialMessagingStore(store);
  }

  @Public()
  @Get()
  @ApiOperation({ summary: 'Valida o callback Meta Cloud jurídico' })
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    if (
      !this.environment?.metaWebhookVerifyToken ||
      mode !== 'subscribe' ||
      token !== this.environment.metaWebhookVerifyToken ||
      !/^\d+$/.test(challenge ?? '')
    )
      throw new UnauthorizedException();
    return challenge;
  }

  @Public()
  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Recebe mensagens Meta Cloud do PACEC Jud' })
  async receive(
    @Body() payload: unknown,
    @Req() request: Request & { rawBody?: Buffer },
    @Headers('x-hub-signature-256') signature?: string,
  ) {
    if (!this.environment)
      throw new ServiceUnavailableException('Integração desativada.');
    try {
      if (
        !request.rawBody ||
        !this.environment.metaAppSecret ||
        !verifyMetaWebhook(
          request.rawBody,
          signature,
          this.environment.metaAppSecret,
        )
      )
        throw new Error('JUDICIAL_WEBHOOK_UNAUTHORIZED');
      const configurations = new Map<string, JudicialMetaConfig | null>();
      let accepted = 0;
      for (const event of normalizeMetaWebhooks(payload)) {
        const instanceId = event.providerInstanceId;
        if (!instanceId) continue;
        if (!configurations.has(instanceId)) {
          const record = await this.store.findActiveWhatsAppInstance(
            'META_CLOUD',
            instanceId,
          );
          const resolved = record
            ? resolveJudicialWhatsApp(this.environment, record)
            : null;
          configurations.set(
            instanceId,
            resolved?.providerKind === 'META_CLOUD' ? resolved : null,
          );
        }
        const config = configurations.get(instanceId);
        if (!config) {
          this.logger.warn(
            `Evento Meta ignorado: Phone Number ID ${instanceId} sem conexão ativa em Configurações.`,
          );
          continue;
        }
        if (await acceptJudicialMetaEvent(config, this.messaging, event))
          accepted++;
      }
      return { accepted: true, events: accepted };
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === 'JUDICIAL_WEBHOOK_UNAUTHORIZED'
      ) {
        this.logger.warn('Webhook Meta rejeitado: assinatura inválida.');
        throw new UnauthorizedException();
      }
      this.logger.error(
        `Falha ao processar webhook Meta: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadRequestException('Evento Meta inválido.');
    }
  }
}
