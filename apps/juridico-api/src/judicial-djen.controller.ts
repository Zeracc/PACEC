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
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  descobrirIdentidades,
  DjenClient,
  DjenError,
  normalizarOab,
  UFS_SECCIONAIS,
} from '@pacec/djen-collector';
import { JudicialDjenStore } from '@pacec/judicial-store/djen';
import { type AuthenticatedUser, CurrentUser } from '@pacec/juridico-auth';
import { z } from 'zod';

// Intimações e editais do DJEN (comunica.pje.jus.br) por advogado. Ver
// docs/entregas/005-juridico-intimacoes-djen.md.

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException('Dados inválidos.');
  return result.data;
}
const canManage = (user: AuthenticatedUser) =>
  ['OWNER', 'ADMIN', 'MANAGER'].includes(user.role);
function writer(user: AuthenticatedUser) {
  if (!canManage(user)) throw new ForbiddenException();
}

/** Valida a OAB com as mesmas regras do cliente (UF real, sufixo preservado). */
function oabFrom(input: { number: string; uf: string; suffix?: string }) {
  try {
    return normalizarOab({
      numero: input.number,
      uf: input.uf,
      sufixo: input.suffix,
    });
  } catch (error) {
    if (error instanceof DjenError)
      throw new BadRequestException(error.message);
    throw error;
  }
}

const domainErrors: Record<string, () => Error> = {
  JUDICIAL_LAWYER_NOT_FOUND: () =>
    new NotFoundException('Advogado não encontrado entre os usuários ativos.'),
  DJEN_OAB_ALREADY_LINKED: () =>
    new ConflictException(
      'Esta OAB já está vinculada a um advogado do escritório.',
    ),
  DJEN_OAB_NOT_FOUND: () => new NotFoundException('OAB não encontrada.'),
  DJEN_SWEEP_NOT_AVAILABLE: () =>
    new BadRequestException(
      'Vincule e confirme ao menos uma OAB antes de solicitar a consulta.',
    ),
  DJEN_COMMUNICATION_NOT_FOUND: () =>
    new NotFoundException('Comunicação não encontrada.'),
};
async function translated<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    const known = error instanceof Error && domainErrors[error.message];
    if (known) throw known();
    throw error;
  }
}

@ApiTags('juridico')
@ApiCookieAuth('access_token')
@Controller('judicial/djen')
export class JudicialDjenController {
  constructor(
    private readonly djen: JudicialDjenStore,
    private readonly client: DjenClient,
  ) {}

  @Get('lawyers')
  @ApiOperation({
    summary:
      'Lista usuários ativos do escritório com OABs confirmadas e situação da consulta ao DJEN',
  })
  lawyers(@CurrentUser() user: AuthenticatedUser) {
    return this.djen.listLawyers(user.organizationId);
  }

  @Get('lawyers/:userId/processes')
  @ApiOperation({
    summary:
      'Lista os processos citados nas comunicações do DJEN do advogado, indicando os já cadastrados no escritório; não cadastra nada',
  })
  lawyerProcesses(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.djen.listLawyerProcesses(user.organizationId, userId);
  }

  @Post('lawyers/:userId/discover')
  @ApiOperation({
    summary:
      'Procura no DJEN os registros de OAB (número, seccional e sufixos) que podem pertencer ao advogado; não grava nada — a equipe confirma cada identidade',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['number', 'uf'],
      properties: {
        number: { type: 'string', example: '123456' },
        uf: { type: 'string', enum: [...UFS_SECCIONAIS] },
      },
    },
  })
  async discover(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: unknown,
  ) {
    writer(user);
    const input = parse(
      z
        .object({ number: z.string().trim().min(1).max(20), uf: z.string() })
        .strict(),
      body,
    );
    const oab = oabFrom(input);
    const lawyer = (await this.djen.listLawyers(user.organizationId)).find(
      (row) => row.id === userId,
    );
    if (!lawyer) throw domainErrors.JUDICIAL_LAWYER_NOT_FOUND!();
    try {
      return await descobrirIdentidades(this.client, {
        numero: oab.numero,
        uf: oab.uf,
        nome: lawyer.name,
        signal: AbortSignal.timeout(90_000),
      });
    } catch (error) {
      const code =
        error instanceof DjenError
          ? error.code
          : error instanceof Error && error.name === 'TimeoutError'
            ? 'DJEN_TIMEOUT'
            : 'UNKNOWN_ERROR';
      console.error(
        JSON.stringify({
          event: 'judicial.djen.discover_failed',
          organizationId: user.organizationId,
          code,
        }),
      );
      throw new ServiceUnavailableException(
        'O DJEN não respondeu à busca agora. Tente novamente em alguns minutos.',
      );
    }
  }

  @Post('lawyers/:userId/oabs')
  @ApiOperation({
    summary:
      'Vincula ao advogado uma identidade de OAB conferida pela equipe; a primeira consulta cria referência e não alerta comunicações antigas',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['number', 'uf', 'identityVerified'],
      properties: {
        number: { type: 'string' },
        suffix: { type: 'string', example: 'N' },
        uf: { type: 'string', enum: [...UFS_SECCIONAIS] },
        identityVerified: { type: 'boolean', enum: [true] },
      },
    },
  })
  confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: unknown,
  ) {
    writer(user);
    const input = parse(
      z
        .object({
          number: z.string().trim().min(1).max(20),
          suffix: z.string().trim().max(3).optional(),
          uf: z.string(),
          // Mesmo padrão dos vínculos de processo: quem envia responde pela
          // conferência. Sufixo pode ser outra pessoa (ex.: o mesmo
          // número com e sem sufixo A), então nada é vinculado sem essa confirmação.
          identityVerified: z.literal(true),
        })
        .strict(),
      body,
    );
    const oab = oabFrom(input);
    return translated(
      this.djen.confirmOab(user.organizationId, user.id, userId, {
        number: oab.numero,
        suffix: oab.sufixo,
        uf: oab.uf,
      }),
    );
  }

  @Post('oabs/:id/revoke')
  @ApiOperation({
    summary:
      'Desvincula uma OAB; comunicações dela deixam de ser gravadas, inclusive de consulta em andamento',
  })
  revoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    writer(user);
    return translated(this.djen.revokeOab(user.organizationId, user.id, id));
  }

  @Post('lawyers/:userId/sweep')
  @ApiOperation({ summary: 'Antecipa a próxima consulta ao DJEN do advogado' })
  sweep(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    writer(user);
    return translated(
      this.djen.requestSweep(user.organizationId, user.id, userId),
    );
  }

  @Get('communications')
  @ApiOperation({
    summary:
      'Lista comunicações do DJEN do escritório (mais recentes primeiro); pending=true traz só novidades sem ciência',
  })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'pending', required: false, enum: ['true', 'false'] })
  communications(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    const input = parse(
      z
        .object({
          userId: z.string().uuid().optional(),
          pending: z.enum(['true', 'false']).optional(),
        })
        .strict(),
      query,
    );
    return this.djen.listCommunications(user.organizationId, {
      userId: input.userId,
      pendingOnly: input.pending === 'true',
    });
  }

  @Post('communications/:id/acknowledge')
  @ApiOperation({
    summary:
      'Registra ciência da comunicação (gestores do escritório ou o próprio advogado)',
  })
  acknowledge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    if (user.role === 'VIEWER') throw new ForbiddenException();
    return translated(
      this.djen.acknowledge(
        user.organizationId,
        user.id,
        id,
        canManage(user) ? undefined : user.id,
      ),
    );
  }
}
