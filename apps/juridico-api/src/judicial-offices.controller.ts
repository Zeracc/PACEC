import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser } from '@pacec/juridico-auth';
import { getPrismaClient } from '@pacec/juridico-database';
import { z } from 'zod';

import { requireSystemAdmin } from './system-admin.js';

/**
 * Escritórios atendidos por esta instância — a única tela que enxerga além do
 * próprio escritório.
 *
 * Por que ela existe: a retenção conta os prazos a partir de
 * `Organization.canceledAt` (docs/juridico-runtime.md), e quem encerra um
 * contrato é o dono do sistema, não o escritório. Um escritório marcando o
 * próprio cancelamento agendaria a exclusão dos dados dos clientes dele.
 *
 * Por que é seguro apesar de cruzar escritórios: aqui se administra a
 * **locação**, não o conteúdo dela. As consultas devolvem nome, datas e
 * contagens; nenhuma rota lê processo, lead, conversa, contato ou mensagem de
 * outro escritório. O isolamento do restante do sistema continua valendo
 * (guardrails 3.1) e está coberto por
 * `packages/crm/src/isolation.integration.test.ts`.
 */
const cancelamento = z.object({
  // O nome digitado tem que bater com o do escritório. Cancelar agenda a
  // exclusão dos processos em 30 dias: não pode acontecer por clique errado.
  confirmacao: z.string().trim().min(1),
  motivo: z.string().trim().max(500).optional().or(z.literal('')),
});

const ACAO = 'encerra ou reativa um escritório';

@ApiTags('judicial-offices')
@ApiCookieAuth('access_token')
@Controller('judicial-offices')
export class JudicialOfficesController {
  @Get()
  @ApiOperation({
    summary: 'Lista os escritórios atendidos por esta instância',
  })
  @ApiResponse({ status: 200, description: 'Escritórios e estado de cada um' })
  @ApiResponse({ status: 403, description: 'Usuário não administra o sistema' })
  async list(@CurrentUser() user: AuthenticatedUser) {
    requireSystemAdmin(user, process.env, ACAO);
    const prisma = getPrismaClient();
    const escritorios = await prisma.organization.findMany({
      // Só o que identifica a locação. Nada de dado de cliente.
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        canceledAt: true,
        _count: { select: { users: true } },
      },
      orderBy: [{ canceledAt: 'asc' }, { name: 'asc' }],
    });
    return {
      escritorios: escritorios.map((escritorio) => ({
        id: escritorio.id,
        nome: escritorio.name,
        slug: escritorio.slug,
        criadoEm: escritorio.createdAt,
        canceladoEm: escritorio.canceledAt,
        usuarios: escritorio._count.users,
        ehOMeu: escritorio.id === user.organizationId,
      })),
    };
  }

  @Post(':id/cancel')
  @ApiOperation({
    summary: 'Marca o encerramento do contrato e inicia a contagem da retenção',
  })
  @ApiResponse({ status: 200, description: 'Escritório encerrado' })
  @ApiResponse({ status: 400, description: 'Confirmação não confere' })
  @ApiResponse({ status: 403, description: 'Usuário não administra o sistema' })
  @ApiResponse({ status: 404, description: 'Escritório não encontrado' })
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    requireSystemAdmin(user, process.env, ACAO);
    const input = cancelamento.parse(body);
    const prisma = getPrismaClient();
    const escritorio = await prisma.organization.findUnique({
      where: { id },
      select: { id: true, name: true, canceledAt: true },
    });
    if (!escritorio) throw new NotFoundException('Escritório não encontrado.');
    if (escritorio.canceledAt)
      throw new BadRequestException('Este escritório já está encerrado.');
    if (input.confirmacao !== escritorio.name)
      throw new BadRequestException(
        'Digite o nome do escritório exatamente como aparece para confirmar.',
      );

    const canceledAt = new Date();
    await prisma.$transaction([
      prisma.organization.update({ where: { id }, data: { canceledAt } }),
      // A auditoria fica no escritório encerrado, com o autor de fora: é lá
      // que a pergunta "quem encerrou isto?" vai ser feita.
      prisma.auditLog.create({
        data: {
          organizationId: id,
          userId: user.id,
          entityType: 'Organization',
          entityId: id,
          action: 'OFFICE_CANCELED',
          after: {
            canceledAt: canceledAt.toISOString(),
            motivo: input.motivo || null,
          },
        },
      }),
    ]);
    return { id, canceladoEm: canceledAt };
  }

  @Post(':id/reactivate')
  @ApiOperation({
    summary: 'Desfaz o encerramento e zera a contagem da retenção',
  })
  @ApiResponse({ status: 200, description: 'Escritório reativado' })
  @ApiResponse({ status: 403, description: 'Usuário não administra o sistema' })
  @ApiResponse({ status: 404, description: 'Escritório não encontrado' })
  async reactivate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    requireSystemAdmin(user, process.env, ACAO);
    const prisma = getPrismaClient();
    const escritorio = await prisma.organization.findUnique({
      where: { id },
      select: { id: true, canceledAt: true },
    });
    if (!escritorio) throw new NotFoundException('Escritório não encontrado.');
    if (!escritorio.canceledAt)
      throw new BadRequestException('Este escritório não está encerrado.');

    await prisma.$transaction([
      prisma.organization.update({ where: { id }, data: { canceledAt: null } }),
      prisma.auditLog.create({
        data: {
          organizationId: id,
          userId: user.id,
          entityType: 'Organization',
          entityId: id,
          action: 'OFFICE_REACTIVATED',
          before: { canceledAt: escritorio.canceledAt.toISOString() },
        },
      }),
    ]);
    // Reativar só para a contagem. O que o expurgo já removeu não volta.
    return { id, canceladoEm: null };
  }
}
