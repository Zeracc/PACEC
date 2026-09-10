import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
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
