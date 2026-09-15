import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { normalizeMetaWebhooks, verifyMetaWebhook } from '@pacec/whatsapp';
import type { Request } from 'express';

import { Public } from '../auth/decorators.js';
import { loadApiEnvironment } from '../config/env.js';
import { WebhookIngestionService } from './webhook-ingestion.service.js';

@Controller('webhooks/whatsapp/meta')
export class MetaWebhookController {
  constructor(private readonly ingestion: WebhookIngestionService) {}

  @Public()
  @Get()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    const expected = loadApiEnvironment().META_WEBHOOK_VERIFY_TOKEN;
    if (
      !expected ||
      mode !== 'subscribe' ||
      token !== expected ||
      !/^\d+$/.test(challenge ?? '')
    )
      throw new UnauthorizedException('Invalid webhook verification.');
    return challenge;
  }

  @Public()
  @Post()
  @HttpCode(200)
  async receive(
    @Body() payload: unknown,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Req() request: Request & { rawBody?: Buffer },
  ) {
    if (
      !request.rawBody ||
      !verifyMetaWebhook(
        request.rawBody,
        signature,
        loadApiEnvironment().META_APP_SECRET ?? '',
      )
    )
      throw new UnauthorizedException('Invalid webhook signature.');
    let events;
    try {
      events = normalizeMetaWebhooks(payload);
    } catch {
      throw new BadRequestException('Invalid Meta webhook payload.');
    }
    for (const event of events)
      await this.ingestion.accept(event.providerInstanceId!, event);
    return { accepted: true };
  }
}
