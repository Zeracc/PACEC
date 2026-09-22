import { Controller, Get, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser, RequirePermissions } from '@pacec/juridico-auth';

import { DashboardService } from './dashboard.service.js';

@ApiTags('dashboard')
@ApiCookieAuth('access_token')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  @RequirePermissions('reports:read')
  summary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.dashboard.summary(user, query);
  }

  @Get('funnel')
  @RequirePermissions('reports:read')
  funnel(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ): unknown {
    return this.dashboard.funnel(user, query);
  }

  @Get('response-times')
  @RequirePermissions('reports:read')
  responseTimes(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.dashboard.responseTimes(user, query);
  }

  @Get('metrics')
  @RequirePermissions('reports:read')
  metrics(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboard.metrics(user);
  }
}
