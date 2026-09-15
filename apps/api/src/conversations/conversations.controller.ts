import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { ConversationsService } from './conversations.service.js';

@ApiTags('conversations')
@ApiCookieAuth('access_token')
@Controller()
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get('conversations')
  @RequirePermissions('conversations:read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.conversations.list(user, query);
  }

  @Get('conversations/:id')
  @RequirePermissions('conversations:read')
  details(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.conversations.details(user, id, query);
  }

  @Post('conversations/:id/messages')
  @RequirePermissions('conversations:write')
  @ApiOperation({ summary: 'Registra uma mensagem manual para envio' })
  @ApiBody({
    schema: {
      type: 'object',
      oneOf: [{ required: ['text'] }, { required: ['template'] }],
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 4096 },
        clientMessageId: { type: 'string', format: 'uuid' },
        template: {
          type: 'object',
          required: ['name', 'language'],
          properties: {
            name: { type: 'string' },
            language: { type: 'string' },
            components: {
              type: 'array',
              items: { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Mensagem adicionada à outbox.' })
  sendMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') conversationId: string,
    @Body()
    input: {
      text?: string;
      clientMessageId?: string;
      template?: { name: string; language: string; components?: unknown[] };
    },
  ) {
    return this.conversations.sendMessage(user, conversationId, input);
  }

  @Post('outbox/:id/retry')
  @HttpCode(202)
  @RequirePermissions('conversations:write')
  @ApiOperation({ summary: 'Reenvia manualmente uma mensagem em dead letter' })
  retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') outboxMessageId: string,
  ) {
    return this.conversations.retryDeadLetter(user, outboxMessageId);
  }

  @Post('messages/:id/retry')
  @HttpCode(202)
  @RequirePermissions('conversations:write')
  @ApiOperation({ summary: 'Reenvia uma mensagem com falha pelo painel' })
  retryMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') messageId: string,
  ) {
    return this.conversations.retryFailedMessage(user, messageId);
  }

  @Delete('messages/:id')
  @HttpCode(200)
  @RequirePermissions('conversations:write')
  @ApiOperation({ summary: 'Exclui uma mensagem recebida da conversa' })
  @ApiResponse({ status: 200, description: 'Mensagem recebida excluida.' })
  deleteInboundMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') messageId: string,
  ) {
    return this.conversations.deleteInboundMessage(user, messageId);
  }

  @Post('conversations/:id/disqualify')
  @HttpCode(200)
  @RequirePermissions('conversations:write', 'leads:write')
  @ApiOperation({
    summary: 'Desqualifica o contato, mesmo antes da qualificacao',
  })
  disqualify(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') conversationId: string,
    @Body() input: { lostReason?: string },
  ) {
    return this.conversations.disqualify(
      user,
      conversationId,
      input.lostReason,
    );
  }

  @Post('conversations/:id/assume')
  @HttpCode(200)
  @RequirePermissions('conversations:write')
  assume(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.conversations.assume(user, id);
  }

  @Patch('conversations/:id/automation')
  @RequirePermissions('conversations:write')
  automation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { paused?: boolean; reason?: string },
  ) {
    return this.conversations.setAutomation(
      user,
      id,
      input.paused ?? true,
      input.reason,
    );
  }

  @Post('conversations/:id/notes')
  @RequirePermissions('conversations:write')
  note(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { content?: string },
  ) {
    return this.conversations.addNote(user, id, input.content);
  }

  @Patch('notes/:id')
  @RequirePermissions('conversations:write')
  editNote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { content?: string },
  ) {
    return this.conversations.editNote(user, id, input.content);
  }
}
