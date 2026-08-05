/** Stable error codes exposed by the provider-agnostic delivery boundary. */
export type UazapiErrorCode =
  | 'UAZAPI_BAD_REQUEST'
  | 'UAZAPI_UNAUTHORIZED'
  | 'UAZAPI_FORBIDDEN'
  | 'UAZAPI_NOT_FOUND'
  | 'UAZAPI_RATE_LIMITED'
  | 'UAZAPI_TIMEOUT'
  | 'UAZAPI_UPSTREAM_ERROR'
  | 'UAZAPI_NETWORK_ERROR'
  | 'UAZAPI_INVALID_RESPONSE';

export class UazapiError extends Error {
  constructor(
    message: string,
    readonly code: UazapiErrorCode,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'UazapiError';
  }
}

export function isUazapiError(error: unknown): error is UazapiError {
  if (error instanceof UazapiError) return true;
  if (!error || typeof error !== 'object') return false;
  const candidate = error as Partial<UazapiError>;
  return (
    candidate.name === 'UazapiError' &&
    typeof candidate.message === 'string' &&
    typeof candidate.code === 'string' &&
    candidate.code.startsWith('UAZAPI_') &&
    typeof candidate.retryable === 'boolean'
  );
}

export function mapUazapiHttpError(status: number): UazapiError {
  if (status === 400 || status === 422) {
    return new UazapiError(
      'Uazapi rejected the request.',
      'UAZAPI_BAD_REQUEST',
      false,
      status,
    );
  }
  if (status === 401) {
    return new UazapiError(
      'Uazapi credentials were rejected.',
      'UAZAPI_UNAUTHORIZED',
      false,
      status,
    );
  }
  if (status === 403) {
    return new UazapiError(
      'Uazapi denied access to this resource.',
      'UAZAPI_FORBIDDEN',
      false,
      status,
    );
  }
  if (status === 404) {
    return new UazapiError(
      'Uazapi resource was not found.',
      'UAZAPI_NOT_FOUND',
      false,
      status,
    );
  }
  if (status === 408) {
    return new UazapiError(
      'Uazapi request timed out.',
      'UAZAPI_TIMEOUT',
      true,
      status,
    );
  }
  if (status === 429) {
    return new UazapiError(
      'Uazapi rate limit reached.',
      'UAZAPI_RATE_LIMITED',
      true,
      status,
    );
  }
  if (status >= 500) {
    return new UazapiError(
      'Uazapi is temporarily unavailable.',
      'UAZAPI_UPSTREAM_ERROR',
      true,
      status,
    );
  }
  return new UazapiError(
    'Uazapi returned an unexpected response.',
    'UAZAPI_INVALID_RESPONSE',
    false,
    status,
  );
}
