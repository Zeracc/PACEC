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
import type { BusinessProcessStatus } from '@pacec/database';

import { CurrentUser, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { ProcessesService } from './processes.service.js';

@ApiTags('business-processes')
@ApiCookieAuth('access_token')
@Controller()
export class ProcessesController {
  constructor(private readonly processes: ProcessesService) {}

  @Get('processes')
  @RequirePermissions('leads:read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.processes.list(user, query);
  }

  @Get('processes/:id')
  @RequirePermissions('leads:read')
  details(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.processes.details(user, id);
  }

  @Get('documents/unassociated')
  @RequirePermissions('leads:read')
  unassociatedDocuments(@CurrentUser() user: AuthenticatedUser) {
    return this.processes.listUnassociatedDocuments(user);
  }

  @Post('leads/:leadId/processes')
  @RequirePermissions('leads:write', 'conversations:write')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('leadId') leadId: string,
    @Body()
    input: {
      responsibleId?: string;
      deadlineAt?: string;
      manualAuthorizationReason?: string;
    },
  ) {
    return this.processes.createForLead(user, leadId, input);
  }

  @Patch('processes/:id')
  @RequirePermissions('leads:write')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      status?: BusinessProcessStatus;
      responsibleId?: string | null;
      deadlineAt?: string | null;
      notes?: string | null;
      corporateData?: Record<string, unknown> | null;
    },
  ) {
    return this.processes.update(user, id, input);
  }

  @Post('processes/:processId/checklist/:itemId/request-again')
  @RequirePermissions('leads:write', 'conversations:write')
  requestAgain(
    @CurrentUser() user: AuthenticatedUser,
    @Param('processId') processId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.processes.requestAgain(user, processId, itemId);
  }

  @Post('processes/:id/request-next-document')
  @RequirePermissions('leads:write', 'conversations:write')
  requestNext(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.processes.requestNext(user, id);
  }

  @Patch('processes/:processId/checklist/:itemId')
  @RequirePermissions('leads:write')
  updateChecklistItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('processId') processId: string,
    @Param('itemId') itemId: string,
    @Body() input: { status?: 'NOT_APPLICABLE' },
  ) {
    return this.processes.updateChecklistItem(
      user,
      processId,
      itemId,
      input.status,
    );
  }

  @Patch('lead-documents/:id/ocr-review')
  @RequirePermissions('leads:write')
  reviewOcr(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: {
      status?: 'VALIDATED' | 'REJECTED';
      correctedData?: Record<string, unknown>;
      reviewNotes?: string;
    },
  ) {
    return this.processes.reviewOcr(user, id, input);
  }

  @Post('lead-documents/:id/ocr-retry')
  @RequirePermissions('leads:write')
  retryOcr(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.processes.retryOcr(user, id);
  }
}
