import { logger } from '@pacec/logger';

import type { UazapiError } from './uazapi.error.js';

/** Logs outbound request metadata only: never headers, bodies or credentials. */
export class UazapiLoggingInterceptor {
  request(path: string, attempt: number) {
    void path;
    void attempt;
    return performance.now();
  }

  success(path: string, attempt: number, startedAt: number, status: number) {
    logger.info('uazapi.request.completed', {
      provider: 'uazapi',
      path,
      attempt,
      status,
      durationMs: Math.round(performance.now() - startedAt),
    });
  }

  failure(
    path: string,
    attempt: number,
    startedAt: number,
    error: UazapiError,
  ) {
    logger.error('uazapi.request.failed', {
      provider: 'uazapi',
      path,
      attempt,
      status: error.status,
      errorCode: error.code,
      retryable: error.retryable,
      durationMs: Math.round(performance.now() - startedAt),
    });
  }
}
