type UazapiStatusResponse = {
  instance?: {
    status?: string;
    lastDisconnectReason?: string | null;
    lastDisconnectAt?: string | null;
  };
  status?: {
    connected?: boolean;
    loggedIn?: boolean;
  };
  error?: string;
  message?: string;
};

const baseUrl = process.env.UAZAPI_BASE_URL?.trim().replace(/\/$/, '');
const token = process.env.UAZAPI_TOKEN?.trim();

if (!baseUrl || !token) {
  console.error(
    JSON.stringify({
      ready: false,
      error: 'UAZAPI_BASE_URL and UAZAPI_TOKEN are required.',
    }),
  );
  process.exit(1);
}

try {
  const response = await fetch(`${baseUrl}/instance/status`, {
    method: 'GET',
    headers: { token },
    signal: AbortSignal.timeout(10_000),
  });
  const payload = (await response
    .json()
    .catch(() => ({}))) as UazapiStatusResponse;

  if (!response.ok) {
    console.error(
      JSON.stringify({
        ready: false,
        httpStatus: response.status,
        error:
          payload.message ?? payload.error ?? 'Uazapi status check failed.',
      }),
    );
    process.exit(1);
  }

  const ready =
    payload.instance?.status === 'connected' &&
    payload.status?.connected === true &&
    payload.status.loggedIn === true;

  console.info(
    JSON.stringify({
      ready,
      checkedAt: new Date().toISOString(),
      instanceStatus: payload.instance?.status ?? 'unknown',
      connected: payload.status?.connected ?? false,
      loggedIn: payload.status?.loggedIn ?? false,
      lastDisconnectReason: payload.instance?.lastDisconnectReason ?? null,
      lastDisconnectAt: payload.instance?.lastDisconnectAt ?? null,
    }),
  );
  process.exit(ready ? 0 : 2);
} catch (error) {
  console.error(
    JSON.stringify({
      ready: false,
      error:
        error instanceof DOMException && error.name === 'TimeoutError'
          ? 'Uazapi status check timed out.'
          : 'Could not reach Uazapi.',
    }),
  );
  process.exit(1);
}
