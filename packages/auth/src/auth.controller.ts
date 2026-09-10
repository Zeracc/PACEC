import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { ApiBody, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AuthService } from './auth.service.js';
import { CurrentUser, Public } from './decorators.js';
import { loadAuthEnvironment } from './environment.js';
import type { AuthenticatedUser } from './types.js';

type LoginInput = { email?: string; password?: string };
type RefreshInput = { refreshToken?: string };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly environment = loadAuthEnvironment();

  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @ApiOperation({ summary: 'Autentica por e-mail e senha' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['email', 'password'],
      properties: {
        email: {
          type: 'string',
          format: 'email',
          example: 'usuario@empresa.com',
        },
        password: { type: 'string', format: 'password', example: 'sua-senha' },
      },
    },
  })
  async login(
    @Body() input: LoginInput | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.login(
      input?.email ?? '',
      input?.password ?? '',
    );
    this.setSessionCookies(response, result.accessToken, result.refreshToken);
    return { user: result.user };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotaciona a sessão a partir do refresh token' })
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: { refreshToken: { type: 'string', format: 'password' } },
    },
  })
  async refresh(
    @Body() input: RefreshInput | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.refresh(
      input?.refreshToken ?? response.req.cookies?.refresh_token ?? '',
    );
    this.setSessionCookies(response, result.accessToken, result.refreshToken);
    return { user: result.user };
  }

  @Post('logout')
  @HttpCode(204)
  @ApiCookieAuth('access_token')
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.auth.logout(
      user,
      response.req.cookies?.refresh_token as string | undefined,
    );
    this.clearSessionCookies(response);
  }

  @Get('me')
  @ApiCookieAuth('access_token')
  async me(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.me(user);
  }

  private setSessionCookies(
    response: Response,
    accessToken: string,
    refreshToken: string,
  ) {
    const secure =
      this.environment.COOKIE_SECURE ??
      this.environment.NODE_ENV === 'production';
    response.cookie('access_token', accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: this.environment.ACCESS_TOKEN_TTL_SECONDS * 1000,
      path: '/',
    });
    response.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: this.environment.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
      path: '/auth',
    });
  }

  private clearSessionCookies(response: Response) {
    response.clearCookie('access_token', { path: '/' });
    response.clearCookie('refresh_token', { path: '/auth' });
  }
}
