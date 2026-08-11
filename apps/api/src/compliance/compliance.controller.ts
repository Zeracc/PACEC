import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUser, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { ComplianceService } from './compliance.service.js';

@ApiTags('compliance')
@ApiCookieAuth('access_token')
@Controller()
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  @Post('contacts/export')
  @RequirePermissions('settings:manage')
  exportContact(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: { phone?: string; email?: string },
  ) {
    return this.compliance.exportContact(user, input);
  }

  @Patch('contacts/:id/reactivate')
  @RequirePermissions('settings:manage')
  reactivate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      source?: string;
      evidence?: string;
      categories?: string[];
      occurredAt?: string;
    },
  ) {
    return this.compliance.recordOptIn(user, id, input);
  }

  @Post('contacts/:id/whatsapp-opt-in')
  @RequirePermissions('settings:manage')
  recordOptIn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      source?: string;
      evidence?: string;
      categories?: string[];
      occurredAt?: string;
    },
  ) {
    return this.compliance.recordOptIn(user, id, input);
  }

  @Get('contacts/:id/whatsapp-consents')
  @RequirePermissions('settings:manage')
  consents(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.compliance.listConsents(user, id);
  }

  @Get('whatsapp-instances/:id/quality')
  @RequirePermissions('settings:manage')
  quality(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.compliance.whatsappQuality(user, id);
  }

  @Get('whatsapp-instances')
  @RequirePermissions('settings:read')
  whatsappInstances(@CurrentUser() user: AuthenticatedUser) {
    return this.compliance.whatsappInstances(user);
  }

  @Post('whatsapp-instances/:id/circuit/reset')
  @RequirePermissions('settings:manage')
  resetCircuit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { reason?: string },
  ) {
    return this.compliance.resetWhatsappCircuit(user, id, input.reason);
  }

  @Get('audit-logs')
  @RequirePermissions('settings:manage')
  audit(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.compliance.audit(user, query);
  }

  @Get('dead-letters')
  @RequirePermissions('settings:manage')
  deadLetters(@CurrentUser() user: AuthenticatedUser) {
    return this.compliance.deadLetters(user);
  }
}
