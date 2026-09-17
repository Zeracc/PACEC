import type { JudicialCaseTribunal, JudicialCollector } from '@pacec/judicial';
import type { JudicialStore, QueryJob } from '@pacec/judicial-store';

// Cada job carrega o tribunal do seu caso (incluindo 'TJMG_AUTO') — quem
// monta o worker decide o que cada valor resolve pra (PJe direto, eproc
// direto, ou o AutoJudicialCollector que tenta os dois). Uma função em vez
// de um Record fixo permite lançar um erro claro pra um tribunal
// desabilitado (ex. eproc sem JURIDICO_ENABLE_EPROC) em vez de exigir que
// todo valor da union tenha sempre um collector pronto.
export type CollectorResolver = (
  tribunal: JudicialCaseTribunal,
) => JudicialCollector;

/**
 * Quem pediu a consulta, pela chave idempotente: intimação do DJEN
 * (`djen:`), cliente pelo WhatsApp (`whatsapp:`) ou equipe no painel (uuid).
 */
export function queryOrigin(requestKey: string | undefined) {
  if (requestKey?.startsWith('djen:')) return 'DJEN';
  if (requestKey?.startsWith('whatsapp:')) return 'WHATSAPP';
  return 'PANEL';
}

export class JudicialQueryProcessor {
  private current?: Promise<void>;
  private abort?: AbortController;
  private stopped = false;
  constructor(
    private readonly store: JudicialStore,
    private readonly resolveCollector: CollectorResolver,
  ) {}
  tick() {
    if (this.stopped) return Promise.resolve();
    return (this.current ??= this.processOne().finally(() => {
      this.current = undefined;
    }));
  }
  async stop() {
    this.stopped = true;
    this.abort?.abort();
    await this.current;
  }
  private async processOne() {
    const job = await this.store.claim();
    if (!job) return;
    const controller = new AbortController();
    this.abort = controller;
    const timer = setTimeout(() => controller.abort(), 180_000);
    let heartbeat: Promise<void> | undefined;
    const interval = setInterval(() => {
      if (heartbeat) return;
      heartbeat = this.store
        .renew(job)
        .then((ok) => {
          if (!ok) controller.abort();
        })
        .catch(() => controller.abort())
        .finally(() => {
          heartbeat = undefined;
        });
    }, 15_000);
    try {
      const collector = this.resolveCollector(job.tribunal);
      const result = await collector.collect({
        processNumber: job.process_number,
        signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      await this.store.complete(job, {
        ...result,
        caseId: job.case_id,
        organizationId: job.organization_id,
      });
    } catch (error) {
      await this.recordFailure(job, error, controller.signal.aborted);
    } finally {
      clearInterval(interval);
      clearTimeout(timer);
      await heartbeat;
      this.abort = undefined;
    }
  }
  private async recordFailure(job: QueryJob, error: unknown, aborted: boolean) {
    const code =
      error instanceof Error &&
      [
        'JUDICIAL_ACCESS_DENIED',
        'LEASE_LOST',
        'SNAPSHOT_SCOPE_MISMATCH',
      ].includes(error.message)
        ? error.message
        : aborted
          ? 'QUERY_ABORTED'
          : 'COLLECTION_FAILED';
    await this.store.fail(
      job,
      code,
      ![
        'JUDICIAL_ACCESS_DENIED',
        'LEASE_LOST',
        'SNAPSHOT_SCOPE_MISMATCH',
      ].includes(code),
    );
    // `code` acima é o vocabulário estável gravado em judicial.queries
    // (só 5 valores possíveis) — colapsa qualquer erro que não seja um dos
    // 3 especiais em 'COLLECTION_FAILED', perdendo a causa real. `rawMessage`
    // preserva o que o collector realmente lançou (ex. 'EPROC_CAPTCHA_FAILED',
    // 'INCOMPLETE_DOCUMENTS'), só pra diagnóstico via log — nunca usado pra
    // decidir comportamento.
    console.error(
      JSON.stringify({
        event: 'judicial.query.failed',
        queryId: job.id,
        caseId: job.case_id,
        origin: queryOrigin(job.request_key),
        attempt: job.attempts,
        code,
        rawMessage: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }),
    );
  }
}
