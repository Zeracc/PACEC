import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { createRepositories, getPrismaClient } from '@pacec/juridico-database';

@Injectable()
export class DashboardService {
  summary(user: AuthenticatedUser, query: Record<string, string | undefined>) {
    return createRepositories(getPrismaClient()).dashboard.summary(
      { organizationId: user.organizationId },
      this.range(query),
    );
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

  metrics(user: AuthenticatedUser) {
    return createRepositories(getPrismaClient()).dashboard.operationalMetrics({
      organizationId: user.organizationId,
    });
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
