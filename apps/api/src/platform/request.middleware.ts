import { createHash, randomUUID } from 'node:crypto';

import { logger, runWithLogContext } from '@pacec/logger';
import type { NextFunction, Request, Response } from 'express';

import type { ApiEnvironment } from '../config/env.js';
import {
  MemoryRateLimitStore,
  type RateLimitStore,
} from './rate-limit.store.js';

export type RequestWithContext = Request & {
  requestId: string;
  user?: { id: string; organizationId: string };
};

const uazapiWebhookSecretPattern =
  /(\/webhooks\/whatsapp\/uazapi\/[^/?#]+\/)[^/?#]+/;
const onboardingTokenPattern = /(\/public\/onboarding\/)[^/?#]+/;

/**
 * Prevents the URL-based Uazapi webhook secret from reaching application logs.
 * Keep this at the logging boundary because Express exposes route parameters
 * through request.path before the controller can validate them.
 */
export function safeRequestPath(path: string) {
  return path
    .replace(uazapiWebhookSecretPattern, '$1[REDACTED]')
    .replace(onboardingTokenPattern, '$1[REDACTED]');
}

export function requestContextMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const received = request.header('x-request-id');
  const requestId =
    received && /^[A-Za-z0-9_-]{8,128}$/.test(received)
      ? received
      : randomUUID();
  (request as RequestWithContext).requestId = requestId;
  response.setHeader('x-request-id', requestId);
  const startedAt = performance.now();
  response.once('finish', () => {
    const contextualRequest = request as RequestWithContext;
    logger.info('http.request.completed', {
      requestId,
      organizationId: contextualRequest.user?.organizationId,
      userId: contextualRequest.user?.id,
      method: request.method,
      path: safeRequestPath(request.path),
      status: response.statusCode,
      duration: Math.round(performance.now() - startedAt),
    });
  });
  return runWithLogContext({ requestId, ipAddress: request.ip }, () => next());
}

export function httpsEnforcementMiddleware(environment: ApiEnvironment) {
  return (request: Request, response: Response, next: NextFunction) => {
    const protocol = request.header('x-forwarded-proto') ?? request.protocol;
    if (environment.NODE_ENV === 'production' && protocol !== 'https') {
      response.status(426).json({
        statusCode: 426,
        error: 'Upgrade Required',
        message: 'HTTPS is required.',
      });
      return;
    }
    next();
  };
}

export function rateLimitMiddleware(
  environment: ApiEnvironment,
  store: RateLimitStore = new MemoryRateLimitStore(),
  onUnavailable?: () => void,
) {
  return async (request: Request, response: Response, next: NextFunction) => {
    const now = Date.now();
    const strictAuthenticationRoute =
      request.method === 'POST' && request.path === '/auth/login';
    const limit = strictAuthenticationRoute
      ? Math.min(environment.RATE_LIMIT_MAX, 10)
      : environment.RATE_LIMIT_MAX;
    const key = `${request.ip}:${strictAuthenticationRoute ? 'login' : 'api'}`;
    let entry;
    try {
      entry = await store.increment(key, environment.RATE_LIMIT_WINDOW_MS);
    } catch {
      onUnavailable?.();
      response.status(503).json({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Request protection service is unavailable.',
      });
      return;
    }
    response.setHeader('x-ratelimit-limit', limit);
    response.setHeader(
      'x-ratelimit-remaining',
      Math.max(0, limit - entry.count),
    );
    if (entry.count > limit) {
      response.setHeader(
        'retry-after',
        Math.ceil((entry.expiresAt - now) / 1_000),
      );
      response.status(429).json({
        statusCode: 429,
        error: 'Too Many Requests',
        message: 'Request limit exceeded.',
      });
      return;
    }
    next();
  };
}

export function loginAccountRateLimitMiddleware(
  environment: ApiEnvironment,
  store: RateLimitStore,
  onLimited?: () => void,
) {
  return async (request: Request, response: Response, next: NextFunction) => {
    if (request.method !== 'POST' || request.path !== '/auth/login') {
      next();
      return;
    }
    const body = request.body as { email?: unknown } | undefined;
    const email =
      typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const identity = createHash('sha256')
      .update(email || 'missing')
      .digest('hex');
    try {
      const entry = await store.increment(
        `login-account:${identity}`,
        environment.LOGIN_RATE_LIMIT_WINDOW_MS,
      );
      if (entry.count > environment.LOGIN_RATE_LIMIT_MAX) {
        onLimited?.();
        response.setHeader(
          'retry-after',
          Math.max(1, Math.ceil((entry.expiresAt - Date.now()) / 1_000)),
        );
        response.status(429).json({
          statusCode: 429,
          error: 'Too Many Requests',
          message: 'Request limit exceeded.',
        });
        return;
      }
      next();
    } catch {
      response.status(503).json({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Request protection service is unavailable.',
      });
    }
  };
}
