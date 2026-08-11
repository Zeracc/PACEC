import { DiscordNotifier } from '@pacec/logger';

import type { ApiEnvironment } from '../config/env.js';

export class SecurityNotifier extends DiscordNotifier {
  constructor(environment: ApiEnvironment) {
    super({
      enabled: environment.SECURITY_ALERTS_ENABLED,
      webhookUrl: environment.DISCORD_ALERT_WEBHOOK_URL,
      service: 'api',
    });
  }
}
