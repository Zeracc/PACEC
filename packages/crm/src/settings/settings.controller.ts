import { Body, Controller, Get, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser, RequirePermissions } from '@pacec/juridico-auth';

import { CrmSettingsService } from './settings.service.js';

@ApiTags('crm-settings')
@ApiCookieAuth('access_token')
@Controller()
export class CrmSettingsController {
  constructor(private readonly settings: CrmSettingsService) {}

  @Get('services')
  @RequirePermissions('leads:read')
  services(@CurrentUser() user: AuthenticatedUser): unknown {
    return this.settings.listServices(user);
  }

  @Get('organization-settings')
  @RequirePermissions('settings:read')
  organization(@CurrentUser() user: AuthenticatedUser): unknown {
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
  ): unknown {
    return this.settings.updateOrganizationSettings(user, input);
  }

  @Get('message-templates')
  @RequirePermissions('settings:read')
  templates(@CurrentUser() user: AuthenticatedUser): unknown {
    return this.settings.listTemplates(user);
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
      isDefault?: boolean;
    },
  ): unknown {
    return this.settings.createTemplate(user, input);
  }

  @Get('pipelines')
  @RequirePermissions('leads:read')
  pipelines(@CurrentUser() user: AuthenticatedUser): unknown {
    return this.settings.listPipelines(user);
  }
}
