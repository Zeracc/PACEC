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
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser, RequirePermissions } from '@pacec/juridico-auth';

import { AppointmentsService } from './appointments.service.js';

@ApiTags('appointments')
@ApiCookieAuth('access_token')
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  @RequirePermissions('leads:read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ): unknown {
    return this.appointments.list(user, query);
  }

  @Post()
  @RequirePermissions('leads:write')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body()
    input: {
      leadId?: string;
      conversationId?: string;
      startsAt?: string;
      assignedUserId?: string;
    },
  ) {
    return this.appointments.create(user, input);
  }

  @Patch(':id/cancel')
  @RequirePermissions('leads:write')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { reason?: string },
  ) {
    return this.appointments.cancel(user, id, input.reason);
  }

  @Patch(':id/outcome')
  @RequirePermissions('leads:write')
  complete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      status?: 'COMPLETED' | 'NO_SHOW';
      summary?: string;
      questionsOrDecisions?: string;
      definedService?: string;
      responsible?: string;
      commercialNotes?: string;
    },
  ) {
    return this.appointments.complete(user, id, input);
  }

  @Patch(':id/lost')
  @RequirePermissions('leads:write')
  markLost(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { reason?: string },
  ) {
    return this.appointments.markLost(user, id, input.reason);
  }

  @Patch(':id/assignee')
  @RequirePermissions('leads:write')
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { assignedUserId?: string },
  ) {
    return this.appointments.assign(user, id, input.assignedUserId);
  }

  @Patch(':id/reschedule')
  @RequirePermissions('leads:write')
  reschedule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { startsAt?: string },
  ) {
    return this.appointments.reschedule(user, id, input.startsAt);
  }
}
