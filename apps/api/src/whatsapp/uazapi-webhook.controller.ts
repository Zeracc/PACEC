import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UazapiError, UazapiWhatsAppProvider } from '@pacec/whatsapp';

import { Public } from '../auth/decorators.js';
import { SecurityNotifier } from '../platform/security-notifier.js';
import { UazapiWebhookCredentialService } from './uazapi-webhook-credential.service.js';
import { WebhookIngestionService } from './webhook-ingestion.service.js';

@ApiTags('webhooks')
@Controller('webhooks/whatsapp/uazapi')
export class UazapiWebhookController {
  constructor(
    private readonly provider: UazapiWhatsAppProvider,
    private readonly ingestion: WebhookIngestionService,
    private readonly securityNotifier: SecurityNotifier,
    private readonly credentials: UazapiWebhookCredentialService,
  ) {}

  @Public()
  @Post(':instanceId/:secret')
  @HttpCode(202)
  @ApiOperation({ summary: 'Recebe e normaliza um evento Uazapi' })
  @ApiParam({
    name: 'instanceId',
    required: true,
    description: 'Identificador externo da instância Uazapi.',
  })
  @ApiParam({
    name: 'secret',
    required: true,
    description: 'Segredo do webhook configurado para esta instância.',
  })
  @ApiBody({
    description: 'Payload original entregue pela Uazapi.',
    schema: { type: 'object', additionalProperties: true },
  })
  @ApiResponse({ status: 202, description: 'Evento recebido e normalizado.' })
  @ApiResponse({ status: 401, description: 'Segredo de webhook inválido.' })
  async receive(
    @Body() payload: unknown,
    @Param('instanceId') instanceId: string,
    @Param('secret') routeSecret: string,
    @Headers('x-pacec-uazapi-hmac-valid') hmacValid?: string,
  ) {
    if (
      !(await this.credentials.verify(
        instanceId,
        routeSecret,
        hmacValid === 'true',
      ))
    ) {
      await this.securityNotifier.alert('security.webhook.signature_invalid', {
        instanceId,
      });
      throw new UnauthorizedException('Invalid webhook signature.');
    }

    try {
      return await this.ingestion.accept(
        instanceId,
        await this.provider.normalizeWebhook(payload, instanceId),
      );
    } catch (error) {
      if (error instanceof UazapiError) {
        throw new BadRequestException('Invalid Uazapi webhook payload.');
      }
      throw error;
    }
  }
}
