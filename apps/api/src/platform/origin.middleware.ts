import type { NextFunction, Request, Response } from 'express';

import type { ApiEnvironment } from '../config/env.js';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export function originProtectionMiddleware(environment: ApiEnvironment) {
  const allowed = new Set(
    environment.CORS_ORIGINS.split(',').map((origin) => origin.trim()),
  );
  return (request: Request, response: Response, next: NextFunction) => {
    if (!environment.CSRF_ORIGIN_CHECK || safeMethods.has(request.method)) {
      next();
      return;
    }
    const hasCookieSession = Boolean(
      request.headers.cookie?.match(
        /(?:^|;\s*)(?:access_token|refresh_token)=/,
      ),
    );
    const hasBearerToken = request
      .header('authorization')
      ?.startsWith('Bearer ');
    if (!hasCookieSession || hasBearerToken) {
      next();
      return;
    }
    const origin = request.header('origin');
    if (origin && allowed.has(origin)) {
      next();
      return;
    }
    response.status(403).json({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Request origin is not allowed.',
    });
  };
}
