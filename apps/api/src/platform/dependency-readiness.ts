import { createConnection } from 'node:net';

import { createClient } from 'redis';

import type { ApiEnvironment } from '../config/env.js';

export async function checkSecurityDependencies(environment: ApiEnvironment) {
  const checks: Record<string, string> = {};
  if (environment.REDIS_URL) {
    const client = createClient({ url: environment.REDIS_URL });
    client.on('error', () => undefined);
    try {
      await client.connect();
      await client.ping();
      checks.redis = 'up';
    } finally {
      if (client.isOpen) await client.quit();
    }
  } else {
    checks.redis = 'disabled';
  }
  checks.malwareScanner =
    environment.MALWARE_SCAN_PROVIDER === 'clamav'
      ? await pingClamAv(
          environment.CLAMAV_HOST!,
          environment.CLAMAV_PORT,
          environment.CLAMAV_TIMEOUT_MS,
        )
      : 'disabled';
  return checks;
}

function pingClamAv(host: string, port: number, timeoutMs: number) {
  return new Promise<string>((resolve, reject) => {
    const socket = createConnection({ host, port });
    const timeout = setTimeout(() => {
      socket.destroy(new Error('ClamAV timeout'));
    }, timeoutMs);
    socket.once('connect', () => socket.write('zPING\0'));
    socket.once('data', (data) => {
      clearTimeout(timeout);
      const response = data.toString('utf8');
      socket.destroy();
      if (response.includes('PONG')) resolve('up');
      else reject(new Error('Invalid ClamAV response'));
    });
    socket.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}
