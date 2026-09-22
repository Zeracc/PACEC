import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import {
  createRepositories,
  getPrismaClient,
  type LeadStatus,
  withTransaction,
} from '@pacec/juridico-database';

const leadStatuses: LeadStatus[] = [
  'NEW',
  'QUALIFYING',
  'QUALIFIED',
  'NURTURING',
  'WON',
  'LOST',
];

@Injectable()
export class LeadsService {
  list(user: AuthenticatedUser, query: Record<string, string | undefined>) {
    const page = this.integer(query.page, 1, 1);
    const pageSize = this.integer(query.pageSize, 20, 1, 100);
    const status =
      query.status && leadStatuses.includes(query.status as LeadStatus)
        ? (query.status as LeadStatus)
        : undefined;
    return createRepositories(getPrismaClient())
      .leads.list(
        { organizationId: user.organizationId },
        {
          search: query.search?.trim(),
          serviceId: query.serviceId,
          pipelineStageId: query.pipelineStageId,
          ownerId: query.ownerId,
          status,
          source: query.source,
          automationActive:
            query.automationActive === undefined
              ? undefined
              : query.automationActive === 'true',
          dateFrom: query.dateFrom ? new Date(query.dateFrom) : undefined,
          dateTo: query.dateTo ? new Date(query.dateTo) : undefined,
          page,
          pageSize,
          sort: ['createdAt', 'updatedAt', 'nextActionAt'].includes(
            query.sort ?? '',
          )
            ? (query.sort as 'createdAt' | 'updatedAt' | 'nextActionAt')
            : 'createdAt',
          direction: query.direction === 'asc' ? 'asc' : 'desc',
        },
      )
      .then((result) => ({
        ...result,
        page,
        pageSize,
        pages: Math.ceil(result.total / pageSize),
      }));
  }

  async details(user: AuthenticatedUser, id: string) {
    const lead = await createRepositories(getPrismaClient()).leads.findDetails(
      { organizationId: user.organizationId },
      id,
    );
    if (!lead) throw new NotFoundException('Lead not found.');
    return lead;
  }

  async move(user: AuthenticatedUser, id: string, stageId?: string) {
    if (!stageId) throw new BadRequestException('Pipeline stage is required.');
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const [lead, target] = await Promise.all([
        repositories.leads.findDetails(scope, id),
        repositories.pipelines.findStage(scope, stageId),
      ]);
      if (!lead || !target)
        throw new NotFoundException('Lead or stage not found.');
      if (lead.pipelineStage.pipelineId !== target.pipelineId) {
        throw new BadRequestException(
          'Stage must belong to the same pipeline.',
        );
      }
      if (
        target.position > (lead.pipelineStage.position ?? 0) + 1 &&
        target.name !== 'Perdido'
      ) {
        throw new BadRequestException(
          'Lead cannot skip mandatory pipeline stages.',
        );
      }
      await repositories.leads.update(scope, id, {
        pipelineStageId: target.id,
      });
      await repositories.leads.recordHistory(scope, id, {
        userId: user.id,
        action: 'PIPELINE_STAGE_CHANGED',
        before: { pipelineStageId: lead.pipelineStageId },
        after: { pipelineStageId: target.id },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Lead',
        entityId: id,
        action: 'LEAD_STAGE_CHANGED',
        before: { pipelineStageId: lead.pipelineStageId },
        after: { pipelineStageId: target.id },
      });
      await repositories.outbox.enqueue(scope, {
        type: 'DOMAIN_EVENT',
        payload: {
          eventName: 'LeadStageChanged',
          aggregateType: 'Lead',
          aggregateId: id,
          organizationId: user.organizationId,
          pipelineStageId: target.id,
          occurredAt: new Date().toISOString(),
        },
      });
      return { updated: true };
    });
  }

  async outcome(
    user: AuthenticatedUser,
    id: string,
    outcome?: string,
    lostReason?: string,
  ) {
    if (!['WON', 'LOST'].includes(outcome ?? '')) {
      throw new BadRequestException('Outcome must be WON or LOST.');
    }
    if (outcome === 'LOST' && !lostReason?.trim()) {
      throw new BadRequestException('Lost reason is required.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const lead = await repositories.leads.findById(scope, id);
      if (!lead) throw new NotFoundException('Lead not found.');
      const now = new Date();
      await repositories.leads.update(scope, id, {
        status: outcome as LeadStatus,
        automationActive: false,
        wonAt: outcome === 'WON' ? now : null,
        lostAt: outcome === 'LOST' ? now : null,
        lostReason: outcome === 'LOST' ? lostReason?.trim() : null,
        nextActionAt: null,
      });
      await repositories.followUps.cancelPendingForLead(
        scope,
        id,
        `LEAD_${outcome}`,
      );
      await repositories.leads.recordHistory(scope, id, {
        userId: user.id,
        action: `LEAD_${outcome}`,
        before: { status: lead.status },
        after: { status: outcome, lostReason: lostReason?.trim() },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Lead',
        entityId: id,
        action: `LEAD_${outcome}`,
      });
      await repositories.outbox.enqueue(scope, {
        type: 'DOMAIN_EVENT',
        payload: {
          eventName: outcome === 'WON' ? 'LeadWon' : 'LeadLost',
          aggregateType: 'Lead',
          aggregateId: id,
          organizationId: user.organizationId,
          occurredAt: now.toISOString(),
        },
      });
      return { updated: true };
    });
  }

  async assign(user: AuthenticatedUser, id: string, ownerId?: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const lead = await repositories.leads.findById(scope, id);
      if (!lead) throw new NotFoundException('Lead not found.');
      if (ownerId) {
        const owner = await repositories.users.findActiveById(scope, ownerId);
        if (!owner)
          throw new BadRequestException('Owner must be an active user.');
      }
      await repositories.outbox.enqueue(scope, {
        type: 'DOMAIN_EVENT',
        payload: {
          eventName: 'LeadOwnerChanged',
          aggregateType: 'Lead',
          aggregateId: id,
          organizationId: user.organizationId,
          ownerId: ownerId ?? null,
          occurredAt: new Date().toISOString(),
        },
      });
      await repositories.leads.update(scope, id, { ownerId: ownerId ?? null });
      await repositories.leads.recordHistory(scope, id, {
        userId: user.id,
        action: 'LEAD_OWNER_CHANGED',
        before: { ownerId: lead.ownerId },
        after: { ownerId: ownerId ?? null },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Lead',
        entityId: id,
        action: 'LEAD_OWNER_CHANGED',
        before: { ownerId: lead.ownerId },
        after: { ownerId: ownerId ?? null },
      });
      if (ownerId) {
        await repositories.notifications.create(scope, {
          userId: ownerId,
          type: 'LEAD_ASSIGNED',
          entityType: 'Lead',
          entityId: id,
          title: 'Uma oportunidade foi atribuída a você.',
        });
      }
      return { updated: true };
    });
  }

  private integer(
    value: string | undefined,
    fallback: number,
    min: number,
    max = Number.MAX_SAFE_INTEGER,
  ) {
    const parsed = Number.parseInt(value ?? '', 10);
    return Number.isFinite(parsed)
      ? Math.min(max, Math.max(min, parsed))
      : fallback;
  }
}
