import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser, RequirePermissions } from '@pacec/juridico-auth';

import { LeadsService } from './leads.service.js';

@ApiTags('leads')
@ApiCookieAuth('access_token')
@Controller('leads')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  @RequirePermissions('leads:read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.leads.list(user, query);
  }

  @Get(':id')
  @RequirePermissions('leads:read')
  details(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.leads.details(user, id);
  }

  @Patch(':id/stage')
  @RequirePermissions('leads:write')
  move(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { pipelineStageId?: string },
  ) {
    return this.leads.move(user, id, input.pipelineStageId);
  }

  @Patch(':id/outcome')
  @RequirePermissions('leads:write')
  outcome(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { outcome?: string; lostReason?: string },
  ) {
    return this.leads.outcome(user, id, input.outcome, input.lostReason);
  }

  @Patch(':id/owner')
  @RequirePermissions('leads:write')
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { ownerId?: string },
  ) {
    return this.leads.assign(user, id, input.ownerId);
  }
}
