import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { createRepositories, getPrismaClient } from '@pacec/database';
import type { Response } from 'express';

import { CurrentUser, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { MediaStorageService } from './media-storage.service.js';

@ApiTags('media')
@ApiCookieAuth('access_token')
@Controller('media')
export class MediaController {
  constructor(private readonly storage: MediaStorageService) {}

  @Get(':id')
  @RequirePermissions('conversations:read')
  async access(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res() response: Response,
  ) {
    const media = await createRepositories(
      getPrismaClient(),
    ).messageMedia.findById({ organizationId: user.organizationId }, id);
    if (!media || media.status !== 'AVAILABLE') {
      throw new NotFoundException('Media is unavailable.');
    }
    const url = await this.storage.accessUrl(media);
    if (!url) throw new NotFoundException('Media is unavailable.');
    response.setHeader('cache-control', 'private, max-age=240');
    response.redirect(302, url);
  }
}
