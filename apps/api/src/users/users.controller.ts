import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUser, RequirePermissions } from '../auth/decorators.js';
import type { AuthenticatedUser, UserRole } from '../auth/types.js';
import { UsersService } from './users.service.js';

type CreateUserInput = {
  email?: string;
  name?: string;
  password?: string;
  role?: UserRole;
};
type UpdateUserInput = { name?: string; role?: UserRole };

@ApiTags('users')
@ApiCookieAuth('access_token')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('users:read')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.users.list(user);
  }

  @Post()
  @RequirePermissions('users:manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateUserInput,
  ) {
    return this.users.create(user, input);
  }

  @Patch(':id')
  @RequirePermissions('users:manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: UpdateUserInput,
  ) {
    return this.users.update(user, id, input);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('users:manage')
  async deactivate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    await this.users.deactivate(user, id);
  }
}
