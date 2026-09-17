import {
  type Comunicacao,
  type DjenClient,
  DjenError,
  type Periodo,
  type ResultadoConsulta,
} from '@pacec/djen-collector';
import type { CaseIntimationLink } from '@pacec/judicial-store/case-updates';
import type {
  DjenCommunicationRecord,
  DjenSweepJob,
  JudicialDjenStore,
} from '@pacec/judicial-store/djen';

// Varredura de comunicações do DJEN por advogado. Fila e processador
// próprios: não compartilha tick com JudicialQueryProcessor (navegador) nem
// com as entregas de WhatsApp, para uma não atrasar a outra.

/** Janela da primeira varredura de uma identidade (só referência, sem alerta). */
export const DJEN_BASELINE_DAYS = 30;
/**
 * Quantos dias antes do último dia coberto a varredura recomeça. Publicação
 * pode entrar com atraso na API; repetir dias é barato (a gravação é
 * idempotente por id do DJEN), perder um não.
 */
export const DJEN_OVERLAP_DAYS = 4;

export type DjenWorkerEnvironment = {
  enabled: boolean;
  intervalMinutes: number;
};

export function loadDjenWorkerEnvironment(
  env: Record<string, string | undefined>,
): DjenWorkerEnvironment {
  const enabled = env.JURIDICO_ENABLE_DJEN === 'true';
  const raw = env.JURIDICO_DJEN_INTERVAL_MINUTES?.trim();
  const intervalMinutes = raw ? Number(raw) : 60;
  if (
    !Number.isInteger(intervalMinutes) ||
    intervalMinutes < 15 ||
    intervalMinutes > 1440
  )
    throw new Error(
      'JURIDICO_DJEN_INTERVAL_MINUTES deve ser um inteiro entre 15 e 1440.',
    );
  return { enabled, intervalMinutes };
}

/** Data civil em Brasília: é a data em que o DJEN disponibiliza. */
export function brazilDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + days))
    .toISOString()
    .slice(0, 10);
}

export function sweepPeriods(
  job: Pick<DjenSweepJob, 'coveredUntil' | 'identities'>,
  today: string,
): { regular: Periodo | null; baseline: Periodo | null } {
  const hasRegular = job.identities.some((i) => i.baselineAt !== null);
  const hasBaseline = job.identities.some((i) => i.baselineAt === null);
  // Recomeça antes do último dia coberto, por mais antigo que seja: worker
  // parado por semanas não pode abrir buraco.
  const fromCoverage = addDays(job.coveredUntil ?? today, -DJEN_OVERLAP_DAYS);
  const fromToday = addDays(today, -DJEN_OVERLAP_DAYS);
  return {
    regular: hasRegular
      ? {
          inicio: fromCoverage < fromToday ? fromCoverage : fromToday,
          fim: today,
        }
      : null,
    baseline: hasBaseline
      ? { inicio: addDays(today, -(DJEN_BASELINE_DAYS - 1)), fim: today }
      : null,
  };
}

export function toCommunicationRecord(
  comunicacao: Comunicacao,
): DjenCommunicationRecord {
  const matched = comunicacao.advogadoConsultado?.oab;
  return {
    djenId: comunicacao.id,
    hash: comunicacao.hash,
    tribunal: comunicacao.tribunal,
    courtUnit: comunicacao.orgao,
    processNumber: comunicacao.numeroProcesso,
    communicationType: comunicacao.tipoComunicacao,
    documentType: comunicacao.tipoDocumento,
    medium: comunicacao.meio,
    availableOn: comunicacao.dataDisponibilizacao,
    content: comunicacao.texto,
    link: comunicacao.link,
    active: comunicacao.ativa,
    cancellation: comunicacao.cancelamento
      ? {
          reason: comunicacao.cancelamento.motivo,
          date: comunicacao.cancelamento.data,
        }
      : null,
    recipients: comunicacao.destinatarios,
    lawyers: comunicacao.advogados,
    matchedOab: matched
      ? `${matched.numero}${matched.sufixo}/${matched.uf}`
      : null,
  };
}

/**
 * Uma linha por intimação ligada a processo, só com ids internos. Processo
 * sem contato autorizado vai como aviso: a intimação foi alertada, mas a
 * consulta ao tribunal não pôde ser pedida.
 */
export function logCaseIntimationLinks(
  job: Pick<DjenSweepJob, 'organizationId' | 'userId'>,
  links: CaseIntimationLink[],
) {
  for (const link of links) {
    const line = JSON.stringify({
      event:
        link.query === 'NO_ACTIVE_GRANT'
          ? 'judicial.case_intimation.query_not_requested'
          : 'judicial.case_intimation.linked',
      organizationId: job.organizationId,
      userId: job.userId,
      caseId: link.caseId,
      communicationId: link.communicationId,
      query: link.query,
      notified: link.notified,
    });
    if (link.query === 'NO_ACTIVE_GRANT') console.warn(line);
    else console.log(line);
  }
}

type SweepStore = Pick<
  JudicialDjenStore,
  'claimSweep' | 'renewSweep' | 'completeSweep' | 'failSweep'
>;
type SweepClient = Pick<DjenClient, 'consultar'>;

export class DjenSweepProcessor {
  private current?: Promise<void>;
  private abort?: AbortController;
  private stopped = false;

  constructor(
    private readonly store: SweepStore,
    private readonly client: SweepClient,
    private readonly options: {
      intervalMinutes: number;
      now?: () => Date;
      timeoutMs?: number;
    },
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
    const job = await this.store.claimSweep();
    if (!job) return;
    const controller = new AbortController();
    this.abort = controller;
    // Limite folgado: o DJEN permite 20 requisições por janela e o cliente
    // espera o Retry-After quando estoura.
    const timer = setTimeout(
      () => controller.abort(),
      this.options.timeoutMs ?? 10 * 60_000,
    );
    let heartbeat: Promise<void> | undefined;
    const interval = setInterval(() => {
      if (heartbeat) return;
      heartbeat = this.store
        .renewSweep(job)
        .then((ok) => {
          if (!ok) controller.abort();
        })
        .catch(() => controller.abort())
        .finally(() => {
          heartbeat = undefined;
        });
    }, 15_000);
    try {
      const today = brazilDate((this.options.now ?? (() => new Date()))());
      const periods = sweepPeriods(job, today);
      const identity = (i: DjenSweepJob['identities'][number]) => ({
        numero: i.number,
        sufixo: i.suffix,
        uf: i.uf,
      });
      const regularIdentities = job.identities.filter((i) => i.baselineAt);
      const baselineIdentities = job.identities.filter((i) => !i.baselineAt);
      const regular: ResultadoConsulta | null = periods.regular
        ? await this.client.consultar({
            oabs: regularIdentities.map(identity),
            periodo: periods.regular,
            signal: controller.signal,
          })
        : null;
      const baseline: ResultadoConsulta | null = periods.baseline
        ? await this.client.consultar({
            oabs: baselineIdentities.map(identity),
            periodo: periods.baseline,
            signal: controller.signal,
          })
        : null;
      controller.signal.throwIfAborted();
      const saved = await this.store.completeSweep(job, {
        coveredUntil: today,
        regular: (regular?.comunicacoes ?? []).map(toCommunicationRecord),
        baseline: (baseline?.comunicacoes ?? []).map(toCommunicationRecord),
        baselineIdentityIds: baselineIdentities.map((i) => i.id),
        staleTribunals: (regular ?? baseline)?.tribunaisDefasados ?? null,
        nextRunInMinutes: this.options.intervalMinutes,
      });
      logCaseIntimationLinks(job, saved.links);
    } catch (error) {
      const code =
        error instanceof DjenError
          ? error.code
          : error instanceof Error && error.message === 'LEASE_LOST'
            ? 'LEASE_LOST'
            : controller.signal.aborted
              ? 'SWEEP_ABORTED'
              : 'SWEEP_FAILED';
      await this.store.failSweep(job, code, this.options.intervalMinutes);
      // Sem OAB, nome ou texto de comunicação no log: só identificadores
      // internos e o código. Mensagens de DjenError citam a OAB, então delas
      // fica só o código (que já identifica a causa).
      console.error(
        JSON.stringify({
          event: 'judicial.djen.sweep.failed',
          organizationId: job.organizationId,
          userId: job.userId,
          code,
          rawMessage:
            error instanceof DjenError
              ? undefined
              : error instanceof Error
                ? error.message
                : String(error),
        }),
      );
    } finally {
      clearInterval(interval);
      clearTimeout(timer);
      await heartbeat;
      this.abort = undefined;
    }
  }
}
