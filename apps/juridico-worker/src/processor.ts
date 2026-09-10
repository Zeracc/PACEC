import type { JudicialCollector } from '@pacec/judicial';
import type { JudicialStore, QueryJob } from '@pacec/judicial-store';

export class JudicialQueryProcessor {
  private current?: Promise<void>;
  private abort?: AbortController;
  private stopped = false;
  constructor(
    private readonly store: JudicialStore,
    private readonly collector: JudicialCollector,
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
      const result = await this.collector.collect({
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
    console.error(
      JSON.stringify({ event: 'judicial.query.failed', queryId: job.id, code }),
    );
  }
}
