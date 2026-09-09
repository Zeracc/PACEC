import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { CompanyOnboardingStatus } from '@pacec/database';

import { CurrentUser, Public, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { OnboardingService } from './onboarding.service.js';

type UploadedDocument = {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
};

@ApiTags('company-onboarding')
@ApiCookieAuth('access_token')
@Controller()
export class OnboardingController {
  constructor(private readonly onboardings: OnboardingService) {}

  @Public()
  @Get('public/onboarding/:token')
  publicDetails(@Param('token') token: string) {
    return this.onboardings.getPublic(token);
  }

  @Public()
  @Patch('public/onboarding/:token/company')
  saveCompany(
    @Param('token') token: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.onboardings.updateCompany(token, input);
  }

  @Public()
  @Patch('public/onboarding/:token/company/draft')
  saveCompanyDraft(
    @Param('token') token: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.onboardings.updateCompany(token, input, { partial: true });
  }

  @Public()
  @Post('public/onboarding/:token/partners')
  addPartner(
    @Param('token') token: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.onboardings.createPartner(token, input);
  }

  @Public()
  @Patch('public/onboarding/:token/partners/:partnerId')
  savePartner(
    @Param('token') token: string,
    @Param('partnerId') partnerId: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.onboardings.updatePartner(token, partnerId, input);
  }

  @Public()
  @Delete('public/onboarding/:token/partners/:partnerId')
  removePartner(
    @Param('token') token: string,
    @Param('partnerId') partnerId: string,
  ) {
    return this.onboardings.deletePartner(token, partnerId);
  }

  @Public()
  @Post('public/onboarding/:token/partners/:partnerId/documents/:type')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024, files: 1 },
    }),
  )
  upload(
    @Param('token') token: string,
    @Param('partnerId') partnerId: string,
    @Param('type') type: string,
    @UploadedFile() file?: UploadedDocument,
  ) {
    return this.onboardings.uploadDocument(token, partnerId, type, file);
  }

  @Public()
  @Post('public/onboarding/:token/submit')
  submit(
    @Param('token') token: string,
    @Body() input: { truthAccepted?: boolean },
  ) {
    return this.onboardings.submit(token, input.truthAccepted === true);
  }

  @Get('onboardings')
  @RequirePermissions('leads:read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: CompanyOnboardingStatus,
  ) {
    return this.onboardings.list(user, status);
  }

  @Get('onboardings/:id')
  @RequirePermissions('leads:read')
  details(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.onboardings.details(user, id);
  }

  @Post('onboardings/:id/issues')
  @RequirePermissions('leads:write', 'conversations:write')
  issue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.onboardings.createIssue(user, id, input);
  }

  @Patch('onboardings/:id/documents/:documentId')
  @RequirePermissions('leads:write')
  reviewDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Body() input: { status?: 'APPROVED' | 'REJECTED'; reason?: string },
  ) {
    return this.onboardings.reviewDocument(user, id, documentId, input);
  }

  @Patch('onboardings/:id/status')
  @RequirePermissions('leads:write')
  status(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: { status: CompanyOnboardingStatus },
  ) {
    return this.onboardings.updateStatus(user, id, input.status);
  }
}
