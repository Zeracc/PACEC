import { BadRequestException, Injectable } from '@nestjs/common';
import {
  DIAS_SEM_CONSULTA,
  type JudicialPanelMetrics,
  judicialPanelMetrics,
} from '@pacec/judicial-store';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { createRepositories, getPrismaClient } from '@pacec/juridico-database';

@Injectable()
export class DashboardService {
  /**
   * Números do CRM e do schema `judicial` no mesmo objeto. O Painel do
   * Jurídico mostrava contagens do Contábil, que davam sempre zero e, no caso
   * dos "processos", falavam de abertura de empresa (entrega 020).
   */
  private async judicialMetrics(organizationId: string) {
    const consulta = judicialPanelMetrics({ organizationId });
    const [linha] = await getPrismaClient().$queryRawUnsafe<
      JudicialPanelMetrics[]
    >(consulta.sql, ...consulta.values);
    return linha;
  }

  async summary(
    user: AuthenticatedUser,
    query: Record<string, string | undefined>,
  ) {
    const [crm, judicial] = await Promise.all([
      createRepositories(getPrismaClient()).dashboard.summary(
        { organizationId: user.organizationId },
        this.range(query),
      ),
      this.judicialMetrics(user.organizationId),
    ]);
    return {
      ...crm,
      processosSemConsulta: judicial?.processosSemConsulta ?? 0,
      diasSemConsulta: DIAS_SEM_CONSULTA,
    };
  }

  funnel(
    user: AuthenticatedUser,
    query: Record<string, string | undefined>,
  ): unknown {
    return createRepositories(getPrismaClient()).dashboard.funnel(
      { organizationId: user.organizationId },
      {
        ...this.range(query),
        serviceId: query.serviceId,
        ownerId: query.ownerId,
      },
    );
  }

  responseTimes(
    user: AuthenticatedUser,
    query: Record<string, string | undefined>,
  ) {
    return createRepositories(getPrismaClient())
      .dashboard.responseTimes(
        { organizationId: user.organizationId },
        this.range(query),
      )
      .then((items) =>
        items.map((item) => ({
          ...item,
          responses: Number(item.responses),
          overLimit: Number(item.overLimit),
        })),
      );
  }

  async metrics(user: AuthenticatedUser) {
    const [crm, judicial] = await Promise.all([
      createRepositories(getPrismaClient()).dashboard.operationalMetrics({
        organizationId: user.organizationId,
      }),
      this.judicialMetrics(user.organizationId),
    ]);
    return {
      ...crm,
      entregas: judicial?.entregas ?? {},
      recebidasEm24h: judicial?.recebidasEm24h ?? 0,
      falhasDeEnvio: judicial?.falhasDeEnvio ?? 0,
      enviosIncertos: judicial?.enviosIncertos ?? 0,
    };
  }

  private range(query: Record<string, string | undefined>) {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1_000);
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      from > to
    ) {
      throw new BadRequestException('Invalid reporting period.');
    }
    return { from, to };
  }
}
