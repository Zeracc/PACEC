import { Injectable } from '@nestjs/common';

import { mapUazapiHttpError, UazapiError } from './uazapi.error.js';
import { UazapiLoggingInterceptor } from './uazapi-logging.interceptor.js';

type UazapiHttpClientOptions = {
  baseUrl: string;
  token: string;
  timeoutMs: number;
  maxRetries: number;
  fetchFn?: typeof fetch;
  loggingInterceptor?: UazapiLoggingInterceptor;
};

@Injectable()
export class UazapiHttpClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly loggingInterceptor: UazapiLoggingInterceptor;

  constructor(private readonly options: UazapiHttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.fetchFn = options.fetchFn ?? fetch;
    this.loggingInterceptor =
      options.loggingInterceptor ?? new UazapiLoggingInterceptor();
  }

  async post<TResponse>(
    path: string,
    body: unknown,
    idempotencyKey?: string,
  ): Promise<TResponse> {
    let lastError: UazapiError | undefined;

    for (
      let attempt = 1;
      attempt <= this.options.maxRetries + 1;
      attempt += 1
    ) {
      const startedAt = this.loggingInterceptor.request(path, attempt);
      try {
        const response = await this.fetchWithTimeout(
          path,
          body,
          idempotencyKey,
        );
        if (!response.ok) {
          throw mapUazapiHttpError(response.status);
        }

        const payload = (await response.json()) as TResponse;
        this.loggingInterceptor.success(
          path,
          attempt,
          startedAt,
          response.status,
        );
        return payload;
      } catch (error) {
        const normalized = this.normalizeError(error);
        this.loggingInterceptor.failure(path, attempt, startedAt, normalized);
        lastError = normalized;

        if (!normalized.retryable || attempt > this.options.maxRetries) break;
        await this.waitForRetry(attempt);
      }
    }

    throw (
      lastError ??
      new UazapiError('Uazapi request failed.', 'UAZAPI_NETWORK_ERROR', true)
    );
  }

  private async fetchWithTimeout(
    path: string,
    body: unknown,
    idempotencyKey?: string,
  ): Promise<Response> {
    const signal = AbortSignal.timeout(this.options.timeoutMs);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      token: this.options.token,
    };
    if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey;

    return this.fetchFn(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  }

  private normalizeError(error: unknown): UazapiError {
    if (error instanceof UazapiError) return error;
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return new UazapiError(
        'Uazapi request timed out.',
        'UAZAPI_TIMEOUT',
        true,
      );
    }
    return new UazapiError(
      'Could not reach Uazapi.',
      'UAZAPI_NETWORK_ERROR',
      true,
    );
  }

  private async waitForRetry(attempt: number) {
    const backoffMs = 100 * 2 ** (attempt - 1);
    await new Promise<void>((resolve) => setTimeout(resolve, backoffMs));
  }
}
