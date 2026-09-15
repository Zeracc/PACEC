import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createRepositories,
  getPrismaClient,
  type Prisma,
  type ServiceBillingCycle,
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
  processType?: string;
  isActive?: boolean;
  qualificationFields?: string[];
  requiresMeeting?: boolean;
  meetingDurationMinutes?: number;
  meetingLeadTimeHours?: number;
  amountInCents?: number;
  setupFeeInCents?: number;
  billingCycle?: ServiceBillingCycle;
};

type DocumentRequirementInput = {
  code?: string;
  name?: string;
  description?: string;
  isRequired?: boolean;
  ocrEnabled?: boolean;
  acceptedMimeTypes?: string[];
  position?: number;
  isActive?: boolean;
};

const supportedDocumentMimeTypes = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

const supportedProcessTypes = ['GENERAL', 'ABERTURA_DE_EMPRESA'] as const;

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
        processType: this.processType(input.processType, true),
        isActive: input.isActive,
        ...configuration,
      });
      if (input.amountInCents !== undefined) {
        const price = this.priceConfiguration(input);
        await repositories.servicePrices.createVersion(
          scope,
          service.id,
          price,
        );
      }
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

  async createServicePrice(
    user: AuthenticatedUser,
    serviceId: string,
    input: {
      amountInCents?: number;
      setupFeeInCents?: number;
      billingCycle?: ServiceBillingCycle;
    },
  ) {
    const price = this.priceConfiguration(input);
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const service = await repositories.services.findById(scope, serviceId);
      if (!service) throw new NotFoundException('Service not found.');
      const created = await repositories.servicePrices.createVersion(
        scope,
        serviceId,
        price,
      );
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'ServicePrice',
        entityId: created.id,
        action: 'SERVICE_PRICE_VERSION_CREATED',
        after: {
          serviceId,
          version: created.version,
          amountInCents: created.amountInCents,
          setupFeeInCents: created.setupFeeInCents,
          billingCycle: created.billingCycle,
        },
      });
      return created;
    });
  }

  async createDocumentRequirement(
    user: AuthenticatedUser,
    serviceId: string,
    input: DocumentRequirementInput,
  ) {
    const code = input.code?.trim().toLowerCase();
    const name = input.name?.trim();
    if (!code || !/^[a-z0-9_]{2,50}$/.test(code) || !name) {
      throw new BadRequestException('Invalid document requirement.');
    }
    const configuration = this.documentRequirementConfiguration(input, true);
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const [service, existing] = await Promise.all([
        repositories.services.findById(scope, serviceId),
        repositories.serviceDocumentRequirements.findByCode(
          scope,
          serviceId,
          code,
        ),
      ]);
      if (!service) throw new NotFoundException('Service not found.');
      if (existing) {
        throw new BadRequestException(
          'Document requirement code already exists.',
        );
      }
      const requirement = await repositories.serviceDocumentRequirements.create(
        scope,
        {
          serviceId,
          code,
          name,
          description: input.description?.trim(),
          isRequired: configuration.isRequired!,
          ocrEnabled: configuration.ocrEnabled!,
          acceptedMimeTypes: configuration.acceptedMimeTypes!,
          position: configuration.position!,
        },
      );
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'ServiceDocumentRequirement',
        entityId: requirement.id,
        action: 'DOCUMENT_REQUIREMENT_CREATED',
        after: {
          serviceId,
          code,
          name,
          ...configuration,
        },
      });
      return requirement;
    });
  }

  async updateDocumentRequirement(
    user: AuthenticatedUser,
    id: string,
    input: DocumentRequirementInput,
  ) {
    const name = input.name?.trim();
    if (input.name !== undefined && !name) {
      throw new BadRequestException('Document requirement name is required.');
    }
    const configuration = this.documentRequirementConfiguration(input, false);
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const existing = await repositories.serviceDocumentRequirements.findById(
        scope,
        id,
      );
      if (!existing) {
        throw new NotFoundException('Document requirement not found.');
      }
      if (
        Array.isArray(configuration.acceptedMimeTypes) &&
        configuration.acceptedMimeTypes.length === 0 &&
        (configuration.ocrEnabled ?? existing.ocrEnabled)
      ) {
        throw new BadRequestException('Text fields cannot enable OCR.');
      }
      const result = await repositories.serviceDocumentRequirements.update(
        scope,
        id,
        {
          name,
          description:
            input.description === undefined
              ? undefined
              : input.description.trim() || null,
          isActive: input.isActive,
          ...configuration,
        },
      );
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'ServiceDocumentRequirement',
        entityId: id,
        action: 'DOCUMENT_REQUIREMENT_UPDATED',
        before: {
          name: existing.name,
          description: existing.description,
          isRequired: existing.isRequired,
          ocrEnabled: existing.ocrEnabled,
          acceptedMimeTypes: existing.acceptedMimeTypes,
          position: existing.position,
          isActive: existing.isActive,
        },
        after: {
          name,
          description: input.description,
          isActive: input.isActive,
          ...configuration,
        },
      });
      return { updated: result.count === 1 };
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
        processType: this.processType(input.processType, false),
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
          processType: existing.processType,
          isActive: existing.isActive,
          qualificationFields: existing.qualificationFields,
          requiresMeeting: existing.requiresMeeting,
          meetingDurationMinutes: existing.meetingDurationMinutes,
          meetingLeadTimeHours: existing.meetingLeadTimeHours,
        },
        after: {
          name: input.name?.trim(),
          description: input.description?.trim(),
          processType: input.processType,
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
      metaTemplateName?: string;
      metaTemplateLanguage?: string;
      metaTemplateComponents?: unknown[];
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
    if (
      (input.metaTemplateName || input.metaTemplateLanguage) &&
      (!/^[a-z0-9_]+$/.test(input.metaTemplateName ?? '') ||
        !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(input.metaTemplateLanguage ?? ''))
    )
      throw new BadRequestException('Invalid Meta template binding.');
    if (referencedVariables.some((variable) => !declared.has(variable))) {
      throw new BadRequestException('Template has undeclared variables.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const template = await repositories.templates.createVersion(scope, {
        code,
        content,
        variables: input.variables ?? [],
        metaTemplateName: input.metaTemplateName,
        metaTemplateLanguage: input.metaTemplateLanguage,
        metaTemplateComponents: input.metaTemplateComponents
          ? (JSON.parse(
              JSON.stringify(input.metaTemplateComponents),
            ) as Prisma.InputJsonValue)
          : undefined,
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

  private processType(value: string | undefined, useDefault: boolean) {
    const processType = value ?? (useDefault ? 'GENERAL' : undefined);
    if (
      processType &&
      !supportedProcessTypes.includes(
        processType as (typeof supportedProcessTypes)[number],
      )
    ) {
      throw new BadRequestException('Invalid service process type.');
    }
    return processType;
  }

  private priceConfiguration(input: {
    amountInCents?: number;
    setupFeeInCents?: number;
    billingCycle?: ServiceBillingCycle;
  }): {
    amountInCents: number;
    setupFeeInCents: number;
    billingCycle: ServiceBillingCycle;
  } {
    const amountInCents = input.amountInCents;
    const setupFeeInCents = input.setupFeeInCents ?? 0;
    if (
      !Number.isInteger(amountInCents) ||
      amountInCents === undefined ||
      amountInCents < 0 ||
      amountInCents > 1_000_000_000 ||
      !Number.isInteger(setupFeeInCents) ||
      setupFeeInCents < 0 ||
      setupFeeInCents > 1_000_000_000
    ) {
      throw new BadRequestException('Invalid service price.');
    }
    const billingCycle = input.billingCycle ?? 'ONE_TIME';
    if (!['ONE_TIME', 'MONTHLY'].includes(billingCycle)) {
      throw new BadRequestException('Invalid billing cycle.');
    }
    return { amountInCents, setupFeeInCents, billingCycle };
  }

  private documentRequirementConfiguration(
    input: DocumentRequirementInput,
    useDefaults: boolean,
  ): {
    isRequired?: boolean;
    ocrEnabled?: boolean;
    acceptedMimeTypes?: Prisma.InputJsonValue;
    position?: number;
  } {
    const acceptedMimeTypes =
      input.acceptedMimeTypes ??
      (useDefaults ? [...supportedDocumentMimeTypes] : undefined);
    const ocrEnabled = input.ocrEnabled ?? (useDefaults ? false : undefined);
    if (
      acceptedMimeTypes &&
      (new Set(acceptedMimeTypes).size !== acceptedMimeTypes.length ||
        acceptedMimeTypes.some(
          (mimeType) =>
            !supportedDocumentMimeTypes.includes(
              mimeType as (typeof supportedDocumentMimeTypes)[number],
            ),
        ))
    ) {
      throw new BadRequestException('Invalid accepted document format.');
    }
    if (acceptedMimeTypes?.length === 0 && ocrEnabled) {
      throw new BadRequestException('Text fields cannot enable OCR.');
    }
    const position = input.position ?? (useDefaults ? 0 : undefined);
    if (
      position !== undefined &&
      (!Number.isInteger(position) || position < 0 || position > 1_000)
    ) {
      throw new BadRequestException('Invalid document requirement position.');
    }
    return {
      isRequired: input.isRequired ?? (useDefaults ? true : undefined),
      ocrEnabled,
      acceptedMimeTypes: acceptedMimeTypes as Prisma.InputJsonValue | undefined,
      position,
    };
  }
}
