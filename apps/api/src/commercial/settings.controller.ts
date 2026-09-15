import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUser, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { CommercialSettingsService } from './settings.service.js';

@ApiTags('commercial-settings')
@ApiCookieAuth('access_token')
@Controller()
export class CommercialSettingsController {
  constructor(private readonly settings: CommercialSettingsService) {}

  @Get('services')
  @RequirePermissions('leads:read')
  services(@CurrentUser() user: AuthenticatedUser) {
    return this.settings.listServices(user);
  }

  @Get('organization-settings')
  @RequirePermissions('settings:read')
  organization(@CurrentUser() user: AuthenticatedUser) {
    return this.settings.organizationSettings(user);
  }

  @Patch('organization-settings')
  @RequirePermissions('settings:manage')
  updateOrganization(
    @CurrentUser() user: AuthenticatedUser,
    @Body()
    input: {
      timezone?: string;
      businessHours?: Record<string, unknown>;
      postClosingFollowUpsEnabled?: boolean;
      postClosingFollowUpSettings?: Record<string, number>;
    },
  ) {
    return this.settings.updateOrganizationSettings(user, input);
  }

  @Post('services')
  @RequirePermissions('settings:manage')
  createService(
    @CurrentUser() user: AuthenticatedUser,
    @Body()
    input: {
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
      billingCycle?: 'ONE_TIME' | 'MONTHLY';
    },
  ) {
    return this.settings.createService(user, input);
  }

  @Post('services/:id/prices')
  @RequirePermissions('settings:manage')
  createServicePrice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      amountInCents?: number;
      setupFeeInCents?: number;
      billingCycle?: 'ONE_TIME' | 'MONTHLY';
    },
  ) {
    return this.settings.createServicePrice(user, id, input);
  }

  @Post('services/:id/document-requirements')
  @RequirePermissions('settings:manage')
  createDocumentRequirement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      code?: string;
      name?: string;
      description?: string;
      isRequired?: boolean;
      ocrEnabled?: boolean;
      acceptedMimeTypes?: string[];
      position?: number;
    },
  ) {
    return this.settings.createDocumentRequirement(user, id, input);
  }

  @Patch('service-document-requirements/:id')
  @RequirePermissions('settings:manage')
  updateDocumentRequirement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      name?: string;
      description?: string;
      isRequired?: boolean;
      ocrEnabled?: boolean;
      acceptedMimeTypes?: string[];
      position?: number;
      isActive?: boolean;
    },
  ) {
    return this.settings.updateDocumentRequirement(user, id, input);
  }

  @Patch('services/:id')
  @RequirePermissions('settings:manage')
  updateService(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      name?: string;
      description?: string;
      processType?: string;
      isActive?: boolean;
      qualificationFields?: string[];
      requiresMeeting?: boolean;
      meetingDurationMinutes?: number;
      meetingLeadTimeHours?: number;
    },
  ) {
    return this.settings.updateService(user, id, input);
  }

  @Get('message-templates')
  @RequirePermissions('settings:read')
  templates(@CurrentUser() user: AuthenticatedUser) {
    return this.settings.listTemplates(user);
  }

  @Get('pipelines')
  @RequirePermissions('leads:read')
  pipelines(@CurrentUser() user: AuthenticatedUser) {
    return this.settings.listPipelines(user);
  }

  @Post('message-templates')
  @RequirePermissions('settings:manage')
  createTemplate(
    @CurrentUser() user: AuthenticatedUser,
    @Body()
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
    return this.settings.createTemplate(user, input);
  }
}
