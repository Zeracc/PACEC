import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUser, Public, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { SalesService } from './sales.service.js';

@ApiTags('commercial-sales')
@ApiCookieAuth('access_token')
@Controller()
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('proposal-templates')
  @RequirePermissions('leads:read')
  listProposalTemplates() {
    return this.sales.listProposalTemplates();
  }

  @Post('leads/:leadId/proposals')
  @RequirePermissions('leads:write')
  createProposal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('leadId') leadId: string,
    @Body()
    input: {
      amountInCents?: number;
      setupFeeInCents?: number;
      discountInCents?: number;
      billingCycle?: 'ONE_TIME' | 'MONTHLY';
      scope?: string;
      estimatedCompletionDays?: number;
      notes?: string;
      validUntil?: string;
      templateKey?: string;
    },
  ) {
    return this.sales.createProposal(user, leadId, input);
  }

  @Post('proposals/:id/send')
  @RequirePermissions('leads:write', 'conversations:write')
  sendProposal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.sales.sendProposal(user, id);
  }

  @Post('proposals/:id/accept')
  @RequirePermissions('leads:write')
  acceptProposal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.sales.acceptProposal(user, id);
  }

  @Public()
  @Get('public/proposals/:token')
  publicProposal(@Param('token') token: string) {
    return this.sales.getPublicProposal(token);
  }

  @Public()
  @Post('public/proposals/:token/accept')
  acceptPublicProposal(@Param('token') token: string) {
    return this.sales.acceptPublicProposal(token);
  }

  @Public()
  @Post('public/proposals/:token/reject')
  rejectPublicProposal(
    @Param('token') token: string,
    @Body() input: { reason?: string },
  ) {
    return this.sales.rejectPublicProposal(token, input.reason);
  }

  @Patch('sales/:id/payment')
  @RequirePermissions('leads:write')
  updatePayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: { paymentStatus?: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' },
  ) {
    return this.sales.updatePayment(user, id, input.paymentStatus);
  }

  @Post('leads/:leadId/documents')
  @RequirePermissions('leads:write')
  attachDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('leadId') leadId: string,
    @Body()
    input: {
      messageMediaId?: string;
      requirementId?: string;
      documentType?: string;
    },
  ) {
    return this.sales.attachDocument(user, leadId, input);
  }

  @Patch('lead-documents/:id/review')
  @RequirePermissions('leads:write')
  reviewDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    input: { status?: 'VALIDATED' | 'REJECTED'; reviewNotes?: string },
  ) {
    return this.sales.reviewDocument(user, id, input);
  }
}
