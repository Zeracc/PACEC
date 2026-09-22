import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser, RequirePermissions } from '@pacec/juridico-auth';

import { FollowUpsService } from './followups.service.js';

@ApiTags('follow-ups')
@ApiCookieAuth('access_token')
@Controller()
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @Get('follow-ups')
  @RequirePermissions('leads:read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ): unknown {
    return this.followUps.list(user, query);
  }

  @Get('follow-up-sequences')
  @RequirePermissions('settings:read')
  sequences(@CurrentUser() user: AuthenticatedUser): unknown {
    return this.followUps.listSequences(user);
  }

  @Post('follow-up-sequences')
  @RequirePermissions('settings:manage')
  createSequence(
    @CurrentUser() user: AuthenticatedUser,
    @Body()
    input: {
      name?: string;
      isActive?: boolean;
      eligibleStages?: string[];
      steps?: Array<{
        position?: number;
        delayMinutes?: number;
        templateCode?: string;
      }>;
    },
  ) {
    return this.followUps.createSequence(user, input);
  }

  @Post('conversations/:id/follow-ups')
  @RequirePermissions('conversations:write')
  schedule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') conversationId: string,
    @Body() input: { sequenceId?: string; scheduledAt?: string },
  ) {
    return this.followUps.schedule(user, conversationId, input);
  }

  @Delete('follow-ups/:id')
  @HttpCode(200)
  @RequirePermissions('conversations:write')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { reason?: string },
  ) {
    return this.followUps.cancel(user, id, input.reason);
  }
}
