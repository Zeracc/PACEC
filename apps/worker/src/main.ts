import { unlink, writeFile } from 'node:fs/promises';

import { disconnectPrisma } from '@pacec/database';

import { loadWorkerEnvironment } from './config/env.js';
import { FollowUpProcessor } from './followup.processor.js';
import { OutboxProcessor } from './outbox.processor.js';

const environment = loadWorkerEnvironment();
console.info(
  JSON.stringify({
    level: 'info',
    message: 'PACEC worker started',
    environment: environment.NODE_ENV,
    pollIntervalMs: environment.WORKER_POLL_INTERVAL_MS,
  }),
);

const processor = new OutboxProcessor(environment);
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
