import { Body, Controller, Headers, Param, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUser, Public, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('payments')
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('payments/:id/mock-confirm')
  @ApiCookieAuth('access_token')
  @RequirePermissions('leads:write')
  confirmMock(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.payments.confirmMock(user, id);
  }

  @Public()
  @Post('webhooks/payments/:provider')
  webhook(
    @Param('provider') provider: string,
    @Headers('x-payment-signature') signature: string | undefined,
    @Body() payload: unknown,
  ) {
    return this.payments.handleWebhook(provider, payload, signature);
  }
}
