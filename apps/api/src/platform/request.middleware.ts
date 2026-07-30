import { randomUUID } from 'node:crypto';

import { logger, runWithLogContext } from '@pacec/logger';
import type { NextFunction, Request, Response } from 'express';

import type { ApiEnvironment } from '../config/env.js';

type RateEntry = { count: number; expiresAt: number };

export type RequestWithContext = Request & {
  requestId: string;
  user?: { id: string; organizationId: string };
};

const uazapiWebhookSecretPattern =
  /(\/webhooks\/whatsapp\/uazapi\/[^/?#]+\/)[^/?#]+/;

/**
 * Prevents the URL-based Uazapi webhook secret from reaching application logs.
 * Keep this at the logging boundary because Express exposes route parameters
 * through request.path before the controller can validate them.
 */
export function safeRequestPath(path: string) {
  return path.replace(uazapiWebhookSecretPattern, '$1[REDACTED]');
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

export function rateLimitMiddleware(environment: ApiEnvironment) {
  const entries = new Map<string, RateEntry>();
  return (request: Request, response: Response, next: NextFunction) => {
    const now = Date.now();
    const strictAuthenticationRoute =
      request.method === 'POST' && request.path === '/auth/login';
    const limit = strictAuthenticationRoute
      ? Math.min(environment.RATE_LIMIT_MAX, 10)
      : environment.RATE_LIMIT_MAX;
    const key = `${request.ip}:${strictAuthenticationRoute ? 'login' : 'api'}`;
    const existing = entries.get(key);
    const entry =
      existing && existing.expiresAt > now
        ? existing
        : {
            count: 0,
            expiresAt: now + environment.RATE_LIMIT_WINDOW_MS,
          };
    entry.count += 1;
    entries.set(key, entry);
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
    if (entries.size > 10_000) {
      for (const [candidateKey, candidate] of entries) {
        if (candidate.expiresAt <= now) entries.delete(candidateKey);
      }
    }
    next();
  };
}
