import { redactSecrets } from '@pacec/config';

type AlertContext = Record<string, string | number | boolean | undefined>;

export class DiscordNotifier {
  private readonly recent = new Map<string, number>();

  constructor(
    private readonly options: {
      enabled: boolean;
      webhookUrl?: string;
      service: string;
    },
  ) {}

  async alert(event: string, context: AlertContext = {}) {
    this.log(event, context);
    if (!this.options.enabled || !this.options.webhookUrl) return;
    const now = Date.now();
    const lastSent = this.recent.get(event) ?? 0;
    if (now - lastSent < 60_000) return;
    this.recent.set(event, now);
    const fields = Object.entries(context)
      .filter((entry): entry is [string, string | number | boolean] =>
        ['string', 'number', 'boolean'].includes(typeof entry[1]),
      )
      .slice(0, 10)
      .map(([name, value]) => ({
        name: name.slice(0, 256),
        value: String(value).slice(0, 1_024),
        inline: true,
      }));
    try {
      const response = await fetch(this.options.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'PACEC Security',
          allowed_mentions: { parse: [] },
          embeds: [
            {
              title: event.slice(0, 256),
              description: `service=${this.options.service}`,
              color: 15_134_336,
              timestamp: new Date().toISOString(),
              fields,
            },
          ],
        }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        this.log('security.alert.discord_failed', {
          status: response.status,
          event,
        });
      }
    } catch {
      this.log('security.alert.discord_failed', { event });
    }
  }

  private log(message: string, context: AlertContext) {
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        service: this.options.service,
        environment: process.env.NODE_ENV ?? 'development',
        message,
        ...redactSecrets(context),
      }),
    );
  }
}
