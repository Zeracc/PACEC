import { AsyncLocalStorage } from 'node:async_hooks';

import { redactSecrets } from '@pacec/config';

export { DiscordNotifier } from './discord-notifier.js';

export type LogContext = Record<string, unknown>;
const contextStorage = new AsyncLocalStorage<LogContext>();

export function runWithLogContext<T>(
  context: LogContext,
  operation: () => T,
): T {
  return contextStorage.run(context, operation);
}

export function updateLogContext(context: LogContext) {
  Object.assign(contextStorage.getStore() ?? {}, context);
}

export function getLogContext(): LogContext {
  return contextStorage.getStore() ?? {};
}

export const logger = {
  info(message: string, context?: LogContext) {
    console.info(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'info',
        service: process.env.SERVICE_NAME ?? 'pacec',
        environment: process.env.NODE_ENV ?? 'development',
        message,
        ...redactSecrets(getLogContext()),
        ...redactSecrets(context ?? {}),
      }),
    );
  },
  error(message: string, context?: LogContext) {
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        service: process.env.SERVICE_NAME ?? 'pacec',
        environment: process.env.NODE_ENV ?? 'development',
        message,
        ...redactSecrets(getLogContext()),
        ...redactSecrets(context ?? {}),
      }),
    );
  },
};
