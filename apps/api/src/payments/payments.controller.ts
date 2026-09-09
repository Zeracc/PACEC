import { Body, Controller, Headers, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Public } from '../auth/decorators.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('payments')
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @Post('public/payments/mock/:reference/confirm')
  confirmMockCheckout(@Param('reference') reference: string) {
    return this.payments.confirmMockCheckout(reference);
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
