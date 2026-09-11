import { loadWebEnvironment } from '../config/env';

const { NEXT_PUBLIC_JURIDICO_API_URL } = loadWebEnvironment();
export const apiBaseUrl = NEXT_PUBLIC_JURIDICO_API_URL;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;

export async function api<T>(
  path: string,
  init: RequestInit = {},
  retry = true,
): Promise<T> {
  const isFormData =
    typeof FormData !== 'undefined' && init.body instanceof FormData;
  const response = await fetch(`${NEXT_PUBLIC_JURIDICO_API_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body && !isFormData
        ? { 'content-type': 'application/json' }
        : {}),
      ...init.headers,
    },
  });
  if (response.status === 401 && retry && path !== '/auth/refresh') {
    refreshing ??= fetch(`${NEXT_PUBLIC_JURIDICO_API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
      .then((result) => result.ok)
      .finally(() => {
        refreshing = null;
      });
    if (await refreshing) return api<T>(path, init, false);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      message?: string | string[];
    } | null;
    const message = Array.isArray(body?.message)
      ? body.message.join(', ')
      : body?.message;
    throw new ApiError(
      message ?? 'Não foi possível concluir a operação.',
      response.status,
    );
  }
  if (response.status === 204) return undefined as T;
  // Some handlers resolve to null, which Nest sends as an empty body
  // instead of the literal "null" — see apps/juridico-web/app/(authenticated)/processes.
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

export function jsonBody(value: unknown): Pick<RequestInit, 'body'> {
  return { body: JSON.stringify(value) };
}
