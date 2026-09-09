import { describe, expect, test } from 'bun:test';
import type { NextFunction, Request, Response } from 'express';

import type { ApiEnvironment } from '../config/env.js';
import { originProtectionMiddleware } from './origin.middleware.js';
import { MemoryRateLimitStore } from './rate-limit.store.js';
import {
  loginAccountRateLimitMiddleware,
  safeRequestPath,
} from './request.middleware.js';

describe('request log path sanitization', () => {
  test('redacts the Uazapi webhook secret while preserving the instance id', () => {
    expect(
      safeRequestPath(
        '/webhooks/whatsapp/uazapi/instance-42/super-secret-webhook-token',
      ),
    ).toBe('/webhooks/whatsapp/uazapi/instance-42/[REDACTED]');
  });

  test('redacts a webhook path when it includes the public API prefix', () => {
    expect(
      safeRequestPath(
        '/api/webhooks/whatsapp/uazapi/instance-42/super-secret-webhook-token',
      ),
    ).toBe('/api/webhooks/whatsapp/uazapi/instance-42/[REDACTED]');
  });

  test('does not alter unrelated request paths', () => {
    expect(safeRequestPath('/auth/login')).toBe('/auth/login');
    expect(safeRequestPath('/conversations/123')).toBe('/conversations/123');
  });

  test('redacts onboarding tokens from every nested public endpoint', () => {
    expect(
      safeRequestPath(
        '/public/onboarding/raw-secret-token/partners/partner-id',
      ),
    ).toBe('/public/onboarding/[REDACTED]/partners/partner-id');
  });
});

describe('login account rate limit', () => {
  test('limits an account independently of email casing', async () => {
    const environment = {
      LOGIN_RATE_LIMIT_WINDOW_MS: 60_000,
      LOGIN_RATE_LIMIT_MAX: 1,
    } as ApiEnvironment;
    const store = new MemoryRateLimitStore();
    const execute = async (email: string) => {
      let status = 200;
      let nextCalled = false;
      const request = {
        method: 'POST',
        path: '/auth/login',
        body: { email },
      } as unknown as Request;
      const response = {
        setHeader: () => undefined,
        status: (value: number) => {
          status = value;
          return response;
        },
        json: () => response,
      } as unknown as Response;
      await loginAccountRateLimitMiddleware(environment, store)(
        request,
        response,
        (() => {
          nextCalled = true;
        }) as NextFunction,
      );
      return { status, nextCalled };
    };

    expect(await execute('USER@example.com')).toEqual({
      status: 200,
      nextCalled: true,
    });
    expect(await execute('user@example.com')).toEqual({
      status: 429,
      nextCalled: false,
    });
  });
});

describe('cookie request origin protection', () => {
  const environment = {
    CSRF_ORIGIN_CHECK: true,
    CORS_ORIGINS: 'https://painel.example.com',
  } as ApiEnvironment;

  function execute(origin?: string) {
    let status = 200;
    let nextCalled = false;
    const request = {
      method: 'POST',
      headers: { cookie: 'access_token=session' },
      header: (name: string) =>
        name.toLowerCase() === 'origin' ? origin : undefined,
    } as unknown as Request;
    const response = {
      status: (value: number) => {
        status = value;
        return response;
      },
      json: () => response,
    } as unknown as Response;
    originProtectionMiddleware(environment)(request, response, (() => {
      nextCalled = true;
    }) as NextFunction);
    return { status, nextCalled };
  }

  test('accepts the configured same origin', () => {
    expect(execute('https://painel.example.com')).toEqual({
      status: 200,
      nextCalled: true,
    });
  });

  test('rejects a cross-site cookie request', () => {
    expect(execute('https://attacker.example')).toEqual({
      status: 403,
      nextCalled: false,
    });
  });
});
