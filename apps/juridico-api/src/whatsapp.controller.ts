import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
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
import { Public } from '@pacec/auth';
import { JudicialMessagingStore, JudicialStore } from '@pacec/judicial-store';
import {
  acceptJudicialMetaWebhook,
  acceptJudicialWebhook,
  loadJudicialWhatsApp,
} from '@pacec/judicial-whatsapp';
import type { Request } from 'express';

@ApiTags('WhatsApp jurídico')
@Controller('webhooks/juridico/uazapi')
export class JudicialWhatsAppController {
  private readonly config = loadJudicialWhatsApp();
  private readonly messaging: JudicialMessagingStore;
  constructor(store: JudicialStore) {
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
    if (!this.config)
      throw new ServiceUnavailableException('Integração desativada.');
    if (this.config.providerKind !== 'UAZAPI')
      throw new ServiceUnavailableException('Provedor UAZAPI desativado.');
    try {
      return await acceptJudicialWebhook(this.config, this.messaging, {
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
  private readonly config = loadJudicialWhatsApp();
  private readonly messaging: JudicialMessagingStore;

  constructor(store: JudicialStore) {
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
      !this.config ||
      this.config.providerKind !== 'META_CLOUD' ||
      mode !== 'subscribe' ||
      token !== this.config.verifyToken ||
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
    if (!this.config)
      throw new ServiceUnavailableException('Integração desativada.');
    if (this.config.providerKind !== 'META_CLOUD')
      throw new ServiceUnavailableException('Provedor Meta Cloud desativado.');
    try {
      return await acceptJudicialMetaWebhook(this.config, this.messaging, {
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
      throw new BadRequestException('Evento Meta inválido.');
    }
  }
}
