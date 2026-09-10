import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'bun:test';

test('HTTP: webhook verifies secret/HMAC without Origin; session and CSRF remain enforced', async () => {
  const port = 32000 + Math.floor(Math.random() * 10000);
  const secret = 'synthetic_webhook_secret_000000000000';
  const hmac = 'synthetic_hmac_secret_000000000000';
  const child = Bun.spawn([process.execPath, 'src/main.ts'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      JURIDICO_DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
      DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
      JURIDICO_JWT_SECRET: 'synthetic_jwt_secret_000000000000000',
      JURIDICO_API_PORT: String(port),
      JURIDICO_WEB_ORIGIN: 'http://localhost:3100',
      JURIDICO_ENABLE_WHATSAPP: 'true',
      JURIDICO_ORGANIZATION_ID: '00000000-0000-4000-8000-000000000001',
      JURIDICO_UAZAPI_INSTANCE_ID: 'legal',
      JURIDICO_UAZAPI_BASE_URL: 'https://synthetic.example.test',
      JURIDICO_UAZAPI_TOKEN: 'synthetic',
      JURIDICO_UAZAPI_WEBHOOK_SECRET: secret,
      JURIDICO_UAZAPI_HMAC_SECRET: hmac,
    },
    stdout: 'ignore',
    stderr: 'pipe',
  });
  const url = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try {
        ready = (await fetch(url + '/health')).ok;
      } catch {
        /* startup */
      }
      if (ready) break;
      await Bun.sleep(100);
    }
    expect(ready).toBe(true);
    expect((await fetch(url + '/judicial/deliveries')).status).toBe(401);
    expect(
      (
        await fetch(url + '/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403);
    const body = JSON.stringify({
      event: 'messages',
      message: { id: 'group', chatid: '5511999990000@g.us', text: 'CONSULTAR' },
    });
    const signature = createHmac('sha256', hmac).update(body).digest('hex');
    const post = (path: string, extra: Record<string, string> = {}) =>
      fetch(url + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...extra },
        body,
      });
    expect(
      (
        await post(`/webhooks/juridico/uazapi/legal/wrong`, {
          'x-hub-signature-256': signature,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await post(`/webhooks/juridico/uazapi/legal/${secret}`, {
          'x-pacec-uazapi-hmac-valid': 'true',
        })
      ).status,
    ).toBe(401);
    const response = await post(`/webhooks/juridico/uazapi/legal/${secret}`, {
      'x-hub-signature-256': signature,
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ ignored: true });
    expect((await fetch(url + '/commercial/settings')).status).toBe(404);
  } finally {
    child.kill();
    await child.exited;
  }
}, 15000);
