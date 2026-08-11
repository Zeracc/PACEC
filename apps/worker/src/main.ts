import { unlink, writeFile } from 'node:fs/promises';

import { hydrateEnvironmentFiles } from '@pacec/config/environment-files';
import { disconnectPrisma } from '@pacec/database';
import { DiscordNotifier } from '@pacec/logger';

import { loadWorkerEnvironment } from './config/env.js';
import { FollowUpProcessor } from './followup.processor.js';
import { OutboxProcessor } from './outbox.processor.js';

hydrateEnvironmentFiles([
  'DATABASE_URL',
  'ENCRYPTION_KEY',
  'UAZAPI_TOKEN',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'PADDLEOCR_API_TOKEN',
  'DISCORD_ALERT_WEBHOOK_URL',
]);
const environment = loadWorkerEnvironment();
console.info(
  JSON.stringify({
    level: 'info',
    message: 'PACEC worker started',
    environment: environment.NODE_ENV,
    pollIntervalMs: environment.WORKER_POLL_INTERVAL_MS,
  }),
);

const notifier = new DiscordNotifier({
  enabled: environment.SECURITY_ALERTS_ENABLED,
  webhookUrl: environment.DISCORD_ALERT_WEBHOOK_URL,
  service: 'worker',
});
const processor = new OutboxProcessor(environment, undefined, notifier);
const followUpProcessor = new FollowUpProcessor();
if (environment.WORKER_HEALTH_FILE) {
  await writeFile(environment.WORKER_HEALTH_FILE, new Date().toISOString());
}
void Promise.all([followUpProcessor.tick(), processor.tick()]);
const interval = setInterval(
  () => void Promise.all([followUpProcessor.tick(), processor.tick()]),
  environment.WORKER_POLL_INTERVAL_MS,
);

const shutdown = async () => {
  clearInterval(interval);
  if (environment.WORKER_HEALTH_FILE) {
    await unlink(environment.WORKER_HEALTH_FILE).catch(() => undefined);
  }
  await disconnectPrisma();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
