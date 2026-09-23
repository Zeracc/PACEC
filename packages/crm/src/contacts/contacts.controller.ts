import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser, RequirePermissions } from '@pacec/juridico-auth';

import { ContactsService } from './contacts.service.js';

@ApiTags('contacts')
@ApiCookieAuth('access_token')
@Controller()
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Post('contacts/:id/whatsapp-opt-in')
  @RequirePermissions('conversations:write')
  @ApiOperation({
    summary: 'Registra o consentimento do contato obtido fora do WhatsApp',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['source', 'evidence', 'categories'],
      properties: {
        source: { type: 'string', example: 'CONTRATO' },
        evidence: {
          type: 'string',
          example: 'Contrato assinado em 22/09/2026',
        },
        categories: {
          type: 'array',
          items: { type: 'string', enum: ['SERVICE', 'UTILITY'] },
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Consentimento registrado' })
  @ApiResponse({
    status: 400,
    description: 'Origem, evidência ou categorias inválidas',
  })
  @ApiResponse({ status: 404, description: 'Contato não encontrado' })
  registerOptIn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    body: {
      source?: string;
      evidence?: string;
      categories?: string[];
      occurredAt?: string;
    },
  ) {
    return this.contacts.registerOptIn(user, id, body);
  }
}
