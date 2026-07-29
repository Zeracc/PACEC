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
  reactivate(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.compliance.reactivateContact(user, id);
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
