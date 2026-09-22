import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import {
  createRepositories,
  getPrismaClient,
  type Prisma,
  withTransaction,
} from '@pacec/juridico-database';

// Minimal settings surface shared by both products: organization settings,
// message templates and pipeline stages. Service-catalog management
// (products/prices/document requirements) is accounting-specific and stays
// out of @pacec/crm — each product owns its own notion of "service".
@Injectable()
export class CrmSettingsService {
  private repositories() {
    return createRepositories(getPrismaClient());
  }

  listServices(user: AuthenticatedUser): unknown {
    return this.repositories().services.list({
      organizationId: user.organizationId,
    });
  }

  listTemplates(user: AuthenticatedUser): unknown {
    return this.repositories().templates.list({
      organizationId: user.organizationId,
    });
  }

  listPipelines(user: AuthenticatedUser): unknown {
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
      postClosingFollowUpsEnabled: organization.postClosingFollowUpsEnabled,
      postClosingFollowUpSettings: organization.postClosingFollowUpSettings,
    };
  }

  async updateOrganizationSettings(
    user: AuthenticatedUser,
    input: {
      timezone?: string;
      businessHours?: Record<string, unknown>;
      postClosingFollowUpsEnabled?: boolean;
      postClosingFollowUpSettings?: Record<string, number>;
    },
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
    if (
      input.postClosingFollowUpSettings &&
      Object.values(input.postClosingFollowUpSettings).some(
        (value) =>
          !Number.isInteger(value) || value < 15 || value > 30 * 24 * 60,
      )
    ) {
      throw new BadRequestException('Invalid post-closing follow-up interval.');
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
          postClosingFollowUpsEnabled: input.postClosingFollowUpsEnabled,
          postClosingFollowUpSettings: input.postClosingFollowUpSettings as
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
          postClosingFollowUpsEnabled: organization.postClosingFollowUpsEnabled,
          postClosingFollowUpSettings: organization.postClosingFollowUpSettings,
        },
        after: {
          timezone: updated.timezone,
          businessHours: updated.businessHours,
          postClosingFollowUpsEnabled: updated.postClosingFollowUpsEnabled,
          postClosingFollowUpSettings: updated.postClosingFollowUpSettings,
        },
      });
      return {
        timezone: updated.timezone,
        businessHours: updated.businessHours,
        postClosingFollowUpsEnabled: updated.postClosingFollowUpsEnabled,
        postClosingFollowUpSettings: updated.postClosingFollowUpSettings,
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
}
