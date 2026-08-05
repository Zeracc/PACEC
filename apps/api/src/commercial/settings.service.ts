import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createRepositories,
  getPrismaClient,
  type Prisma,
  withTransaction,
} from '@pacec/database';

import type { AuthenticatedUser } from '../auth/types.js';

const supportedQualificationFields = [
  'activity',
  'cityState',
  'monthlyRevenue',
  'partners',
  'hasEmployees',
  'deadline',
  'notes',
] as const;

type ServiceSettingsInput = {
  name?: string;
  description?: string;
  isActive?: boolean;
  qualificationFields?: string[];
  requiresMeeting?: boolean;
  meetingDurationMinutes?: number;
  meetingLeadTimeHours?: number;
};

@Injectable()
export class CommercialSettingsService {
  private repositories() {
    return createRepositories(getPrismaClient());
  }

  listServices(user: AuthenticatedUser) {
    return this.repositories().services.list({
      organizationId: user.organizationId,
    });
  }

  async createService(user: AuthenticatedUser, input: ServiceSettingsInput) {
    const name = input.name?.trim();
    if (!name) throw new BadRequestException('Service name is required.');
    const configuration = this.serviceConfiguration(input, true);
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const service = await repositories.services.create(scope, {
        name,
        description: input.description?.trim(),
        isActive: input.isActive,
        ...configuration,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Service',
        entityId: service.id,
        action: 'SERVICE_CREATED',
        after: { name, isActive: service.isActive },
      });
      return service;
    });
  }

  async updateService(
    user: AuthenticatedUser,
    id: string,
    input: ServiceSettingsInput,
  ) {
    const configuration = this.serviceConfiguration(input, false);
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const existing = await repositories.services.findById(scope, id);
      if (!existing) throw new NotFoundException('Service not found.');
      const result = await repositories.services.update(scope, id, {
        name: input.name?.trim(),
        description: input.description?.trim(),
        isActive: input.isActive,
        ...configuration,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Service',
        entityId: id,
        action: 'SERVICE_UPDATED',
        before: {
          name: existing.name,
          description: existing.description,
          isActive: existing.isActive,
          qualificationFields: existing.qualificationFields,
          requiresMeeting: existing.requiresMeeting,
          meetingDurationMinutes: existing.meetingDurationMinutes,
          meetingLeadTimeHours: existing.meetingLeadTimeHours,
        },
        after: {
          name: input.name?.trim(),
          description: input.description?.trim(),
          isActive: input.isActive,
          ...configuration,
        },
      });
      return { updated: result.count === 1 };
    });
  }

  listTemplates(user: AuthenticatedUser) {
    return this.repositories().templates.list({
      organizationId: user.organizationId,
    });
  }

  listPipelines(user: AuthenticatedUser) {
    return this.repositories().pipelines.listWithStages({
      organizationId: user.organizationId,
    });
  }

  async organizationSettings(user: AuthenticatedUser) {
    const organization = await this.repositories().organizations.findById(
      user.organizationId,
    );
    if (!organization) throw new NotFoundException('Organization not found.');
    return {
      id: organization.id,
      name: organization.name,
      timezone: organization.timezone,
      businessHours: organization.businessHours,
    };
  }

  async updateOrganizationSettings(
    user: AuthenticatedUser,
    input: { timezone?: string; businessHours?: Record<string, unknown> },
  ) {
    const timezone = input.timezone?.trim();
    if (timezone) {
      try {
        new Intl.DateTimeFormat('pt-BR', { timeZone: timezone }).format();
      } catch {
        throw new BadRequestException('Invalid timezone.');
      }
    }
    if (
      input.businessHours &&
      Object.values(input.businessHours).some(
        (value) =>
          !Array.isArray(value) ||
          value.length !== 2 ||
          value.some(
            (time) =>
              typeof time !== 'string' ||
              !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time),
          ) ||
          String(value[0]) >= String(value[1]),
      )
    ) {
      throw new BadRequestException('Invalid business hours.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const organization = await repositories.organizations.findById(
        user.organizationId,
      );
      if (!organization) throw new NotFoundException('Organization not found.');
      const updated = await repositories.organizations.updateSettings(
        user.organizationId,
        {
          timezone,
          businessHours: input.businessHours as
            Prisma.InputJsonValue | undefined,
        },
      );
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Organization',
        entityId: user.organizationId,
        action: 'ORGANIZATION_SETTINGS_UPDATED',
        before: {
          timezone: organization.timezone,
          businessHours: organization.businessHours,
        },
        after: {
          timezone: updated.timezone,
          businessHours: updated.businessHours,
        },
      });
      return {
        timezone: updated.timezone,
        businessHours: updated.businessHours,
      };
    });
  }

  async createTemplate(
    user: AuthenticatedUser,
    input: {
      code?: string;
      content?: string;
      variables?: string[];
      isDefault?: boolean;
    },
  ) {
    const code = input.code?.trim().toLowerCase();
    const content = input.content?.trim();
    if (!code || !/^[a-z0-9_]+$/.test(code) || !content) {
      throw new BadRequestException('Invalid template.');
    }
    const referencedVariables = [
      ...content.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g),
    ].map((match) => match[1]);
    const declared = new Set(input.variables ?? []);
    if (referencedVariables.some((variable) => !declared.has(variable))) {
      throw new BadRequestException('Template has undeclared variables.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const template = await repositories.templates.createVersion(scope, {
        code,
        content,
        variables: input.variables ?? [],
        isDefault: input.isDefault,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'MessageTemplate',
        entityId: template.id,
        action: 'MESSAGE_TEMPLATE_CREATED',
        after: { code, version: template.version },
      });
      return template;
    });
  }

  private serviceConfiguration(
    input: ServiceSettingsInput,
    useDefaults: boolean,
  ): {
    qualificationFields?: Prisma.InputJsonValue;
    requiresMeeting?: boolean;
    meetingDurationMinutes?: number;
    meetingLeadTimeHours?: number;
  } {
    const fields =
      input.qualificationFields ??
      (useDefaults ? [...supportedQualificationFields] : undefined);
    if (
      fields &&
      (new Set(fields).size !== fields.length ||
        fields.some(
          (field) =>
            !supportedQualificationFields.includes(
              field as (typeof supportedQualificationFields)[number],
            ),
        ))
    ) {
      throw new BadRequestException('Invalid qualification fields.');
    }
    const duration = input.meetingDurationMinutes;
    if (
      duration !== undefined &&
      (!Number.isInteger(duration) || duration < 15 || duration > 240)
    ) {
      throw new BadRequestException(
        'Meeting duration must be between 15 and 240 minutes.',
      );
    }
    const leadTime = input.meetingLeadTimeHours;
    if (
      leadTime !== undefined &&
      (!Number.isInteger(leadTime) || leadTime < 0 || leadTime > 168)
    ) {
      throw new BadRequestException(
        'Meeting lead time must be between 0 and 168 hours.',
      );
    }
    return {
      qualificationFields: fields as Prisma.InputJsonValue | undefined,
      requiresMeeting: input.requiresMeeting,
      meetingDurationMinutes: duration,
      meetingLeadTimeHours: leadTime,
    };
  }
}
