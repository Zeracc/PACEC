import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'bun:test';

test('HTTP: application boots with shared Nest dependencies and blank optional WhatsApp settings', async () => {
  const port = 32000 + Math.floor(Math.random() * 10000);
  const child = Bun.spawn([process.execPath, 'src/main.ts'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      JURIDICO_DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
      DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
      JURIDICO_JWT_SECRET: 'synthetic_jwt_secret_000000000000000',
      JURIDICO_API_PORT: String(port),
      JURIDICO_WEB_ORIGIN: 'http://localhost:3102',
      JURIDICO_ENABLE_WHATSAPP: 'true',
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      META_APP_SECRET: '',
      META_WEBHOOK_VERIFY_TOKEN: '',
      UAZAPI_BASE_URL: '',
      UAZAPI_WEBHOOK_HMAC_SECRET: '',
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
    // Reprocessamento registrado (404 se não) e protegido por sessão. O
    // Origin do painel passa pela proteção contra CSRF, então o que sobra é
    // a sessão ausente.
    for (const path of [
      '/judicial/deliveries/4b7a3f1e-0000-4000-8000-000000000000/retry',
      '/judicial/queries/4b7a3f1e-0000-4000-8000-000000000000/retry',
    ])
      expect(
        (
          await fetch(url + path, {
            method: 'POST',
            headers: {
              origin: 'http://localhost:3102',
              'content-type': 'application/json',
            },
            body: '{}',
          })
        ).status,
      ).toBe(401);
    // Sem o Origin do painel, mutação nenhuma passa.
    expect(
      (
        await fetch(
          url +
            '/judicial/deliveries/4b7a3f1e-0000-4000-8000-000000000000/retry',
          { method: 'POST' },
        )
      ).status,
    ).toBe(403);
    // Rotas do DJEN registradas (404 se não) e protegidas por sessão.
    expect((await fetch(url + '/judicial/djen/lawyers')).status).toBe(401);
    expect(
      (
        await fetch(
          url +
            '/judicial/djen/lawyers/4b7a3f1e-0000-4000-8000-000000000000/processes',
        )
      ).status,
    ).toBe(401);
    // Intimações do processo registradas e protegidas por sessão.
    expect(
      (
        await fetch(
          url +
            '/judicial/cases/4b7a3f1e-0000-4000-8000-000000000000/intimations',
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(url + '/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403);
    expect((await fetch(url + '/commercial/settings')).status).toBe(404);
    // Follow-ups não existem no Jurídico: o worker jurídico não os executa.
    for (const path of ['/follow-ups', '/follow-up-sequences'])
      expect((await fetch(url + path)).status).toBe(404);
  } finally {
    child.kill();
    await child.exited;
  }
}, 15000);

test('HTTP: Meta Cloud callback verifies token and raw-body signature without Origin', async () => {
  const port = 42000 + Math.floor(Math.random() * 5000);
  const appSecret = 'synthetic_meta_app_secret_000000000';
  const verifyToken = 'synthetic_meta_verify_token_000000';
  const child = Bun.spawn([process.execPath, 'src/main.ts'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      JURIDICO_DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
      DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
      JURIDICO_JWT_SECRET: 'synthetic_jwt_secret_000000000000000',
      JURIDICO_API_PORT: String(port),
      JURIDICO_WEB_ORIGIN: 'http://localhost:3102',
      JURIDICO_ENABLE_WHATSAPP: 'true',
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      META_APP_SECRET: appSecret,
      META_WEBHOOK_VERIFY_TOKEN: verifyToken,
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
    const challenge = new URLSearchParams({
      'hub.mode': 'subscribe',
      'hub.verify_token': verifyToken,
      'hub.challenge': '123456',
    });
    expect(
      await (await fetch(`${url}/webhooks/juridico/meta?${challenge}`)).text(),
    ).toBe('123456');
    challenge.set('hub.verify_token', 'wrong');
    expect(
      (await fetch(`${url}/webhooks/juridico/meta?${challenge}`)).status,
    ).toBe(401);
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        { id: 'waba', changes: [{ field: 'account_update', value: {} }] },
      ],
    });
    const signature = `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
    const post = (sentSignature: string) =>
      fetch(url + '/webhooks/juridico/meta', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': sentSignature,
        },
        body,
      });
    expect((await post('sha256=' + '0'.repeat(64))).status).toBe(401);
    expect((await post(signature)).status).toBe(200);
  } finally {
    child.kill();
    await child.exited;
  }
}, 15000);
