import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { JudicialStore } from '@pacec/judicial-store';
import { JudicialCaseUpdateStore } from '@pacec/judicial-store/case-updates';
import { loadJudicialWhatsAppEnvironment } from '@pacec/judicial-whatsapp';
import { type AuthenticatedUser, CurrentUser } from '@pacec/juridico-auth';
import { z } from 'zod';

// Intimação do DJEN ligada ao processo: revisar, não comunicar ou aprovar o
// aviso ao cliente. Ver docs/entregas/006-juridico-intimacao-processo.md.

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException('Dados inválidos.');
  return result.data;
}
const canManage = (user: AuthenticatedUser) =>
  ['OWNER', 'ADMIN', 'MANAGER'].includes(user.role);
/** Quem não é gestor decide só o que recebeu pela OAB ou do processo de que é responsável. */
function scope(user: AuthenticatedUser) {
  if (user.role === 'VIEWER') throw new ForbiddenException();
  return canManage(user) ? undefined : user.id;
}
const djenId = z.string().regex(/^\d{1,19}$/);

const domainErrors: Record<string, () => Error> = {
  CASE_INTIMATION_NOT_FOUND: () =>
    new NotFoundException('Intimação não encontrada neste processo.'),
  CASE_INTIMATION_FORBIDDEN: () =>
    new ForbiddenException(
      'Só o advogado que recebeu a intimação, o responsável pelo processo ou um gestor decide sobre ela.',
    ),
  CASE_INTIMATION_BASELINE: () =>
    new BadRequestException(
      'Publicação anterior ao vínculo da OAB não gera aviso ao cliente.',
    ),
  CASE_INTIMATION_RECIPIENT_UNCONFIRMED: () =>
    new BadRequestException(
      'A OAB do escritório não consta nesta comunicação. Confira o destinatário antes de comunicar o cliente.',
    ),
  CASE_UPDATE_SUMMARY_REQUIRED: () =>
    new BadRequestException('Escreva o resumo que o cliente vai receber.'),
  CASE_UPDATE_NOTICE_ALREADY_SENT: () =>
    new ConflictException(
      'Este contato já tem um aviso desta intimação em andamento ou enviado.',
    ),
  JUDICIAL_ACCESS_DENIED: () =>
    new ForbiddenException(
      'O contato escolhido não está autorizado neste processo.',
    ),
};
async function translated<T>(
  operation: Promise<T>,
  context: { event: string; organizationId: string; caseId: string },
): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    const known = error instanceof Error && domainErrors[error.message];
    if (known) throw known();
    // Sem resumo, telefone ou texto da intimação no log.
    console.error(
      JSON.stringify({
        ...context,
        code:
          (error as { code?: unknown } | null)?.code ??
          (error instanceof Error ? error.message : 'UNKNOWN_ERROR'),
      }),
    );
    throw error;
  }
}

@ApiTags('juridico')
@ApiCookieAuth('access_token')
@Controller('judicial/cases/:id/intimations')
export class JudicialCaseIntimationsController {
  constructor(
    private readonly store: JudicialStore,
    private readonly updates: JudicialCaseUpdateStore,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Lista as intimações novas do DJEN ligadas ao processo, com a consulta ao tribunal disparada, o rascunho ao cliente e o aviso aprovado',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) caseId: string,
  ) {
    return translated(this.updates.listForCase(user.organizationId, caseId), {
      event: 'judicial.case_intimation.list_failed',
      organizationId: user.organizationId,
      caseId,
    });
  }

  @Post(':djenId/dismiss')
  @ApiOperation({
    summary:
      'Não comunicar o cliente: registra a ciência da publicação para todos que a receberam',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'djenId', description: 'Id da comunicação no DJEN' })
  dismiss(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) caseId: string,
    @Param('djenId') rawDjenId: string,
  ) {
    const onlyForUserId = scope(user);
    const id = parse(djenId, rawDjenId);
    return translated(
      this.updates.dismiss(
        user.organizationId,
        user.id,
        caseId,
        id,
        onlyForUserId,
      ),
      {
        event: 'judicial.case_intimation.dismiss_failed',
        organizationId: user.organizationId,
        caseId,
      },
    );
  }

  @Post(':djenId/notice')
  @ApiOperation({
    summary:
      'Aprova o aviso ao cliente: envia só um aviso curto pedindo que responda VER; o resumo revisado sai depois da resposta, com o vínculo conferido de novo',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'djenId', description: 'Id da comunicação no DJEN' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['grantId', 'summary'],
      properties: {
        grantId: { type: 'string', format: 'uuid' },
        summary: { type: 'string', maxLength: 1000 },
        recipientConfirmed: {
          type: 'boolean',
          description:
            'Obrigatório (true) quando a OAB do escritório não consta na lista de advogados da comunicação',
        },
      },
    },
  })
  async notice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) caseId: string,
    @Param('djenId') rawDjenId: string,
    @Body() body: unknown,
  ) {
    const onlyForUserId = scope(user);
    const id = parse(djenId, rawDjenId);
    const input = parse(
      z
        .object({
          grantId: z.string().uuid(),
          summary: z.string().trim().min(1).max(1000),
          recipientConfirmed: z.boolean().optional(),
        })
        .strict(),
      body,
    );
    // Sem WhatsApp ligado o aviso ficaria parado na fila sem ninguém saber.
    const instance = loadJudicialWhatsAppEnvironment()
      ? await this.store.findActiveWhatsAppInstanceForOrganization(
          user.organizationId,
        )
      : null;
    if (!instance)
      throw new ConflictException(
        'Conecte o WhatsApp do escritório em Configurações antes de comunicar o cliente.',
      );
    return translated(
      this.updates.approveNotice(user.organizationId, user.id, {
        caseId,
        djenId: id,
        grantId: input.grantId,
        summary: input.summary,
        instanceId: instance.externalInstanceId,
        recipientConfirmed: input.recipientConfirmed ?? false,
        onlyForUserId,
      }),
      {
        event: 'judicial.case_intimation.notice_failed',
        organizationId: user.organizationId,
        caseId,
      },
    );
  }
}
