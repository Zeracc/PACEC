import type { StatusTone } from './display-labels';

// Regras de exibição da tela Intimações (DJEN). Ver
// docs/entregas/005-juridico-intimacoes-djen.md.

export type DjenOab = {
  id: string;
  number: string;
  suffix: string;
  uf: string;
  confirmedAt: string;
  baselineAt: string | null;
};

export type DjenLawyer = {
  id: string;
  name: string;
  email: string;
  role: string;
  oabs: DjenOab[];
  next_run_at: string | null;
  last_started_at: string | null;
  last_success_at: string | null;
  covered_until: string | null;
  last_error_code: string | null;
  failures: number | null;
  stale_tribunals: { sigla: string; diasSemEnviar: number | null }[] | null;
  pending: number;
};

export type DjenCandidate = {
  oab: { numero: string; sufixo: string; uf: string };
  nomes: string[];
  comunicacoes: number;
  tribunais: string[];
  confianca: 'exata' | 'provavel' | 'verificar';
};

export type DjenCommunication = {
  id: string;
  user_id: string;
  lawyer_name: string;
  djen_id: string | number;
  tribunal: string;
  court_unit: string;
  process_number: string;
  communication_type: string;
  document_type: string | null;
  medium: 'diario' | 'edital' | 'desconhecido';
  available_on: string;
  content: string;
  link: string | null;
  active: boolean;
  cancellation: { reason: string; date: string | null } | null;
  matched_oab: string | null;
  baseline: boolean;
  first_seen_at: string;
  acknowledged_at: string | null;
  acknowledged_by_name: string | null;
  /** Processo do escritório com o mesmo número CNJ, quando cadastrado. */
  case_id: string | null;
  case_title: string | null;
  client_names: string | null;
};

/** Processo citado nas comunicações de um advogado (tela Equipe). */
export type DjenLawyerProcess = {
  digits: string;
  process_number: string;
  tribunals: string[];
  communications: number;
  pending: number;
  last_available_on: string;
  case_id: string | null;
  case_title: string | null;
  client_names: string | null;
};

/** Alguns tribunais mandam o número sem máscara; 20 dígitos viram o formato CNJ. */
export function formatCnj(process: { digits: string; process_number: string }) {
  const d = process.digits;
  if (d.length !== 20) return process.process_number;
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}`;
}

/**
 * O que a equipe pode fazer com o processo citado. O cadastro é sempre em
 * Processos, com cliente e WhatsApp autorizados, e a consulta automática só
 * atende o TJMG (segmento 8, tribunal 13), a mesma regra da API.
 */
export function processRegistration(
  process: DjenLawyerProcess,
):
  | { kind: 'registered'; href: string }
  | { kind: 'available'; href: string }
  | { kind: 'unsupported' } {
  if (process.case_id)
    return { kind: 'registered', href: `/processes/${process.case_id}` };
  if (process.digits.length === 20 && process.digits.slice(13, 16) === '813')
    return {
      kind: 'available',
      href: `/processes?numero=${encodeURIComponent(formatCnj(process))}`,
    };
  return { kind: 'unsupported' };
}

export const formatOab = (oab: {
  number: string;
  suffix: string;
  uf: string;
}) => `${oab.number}${oab.suffix}/${oab.uf}`;

/**
 * Só o número informado vem marcado. Variante com sufixo pode ser outra
 * pessoa (medido: o mesmo número com e sem sufixo A), então a equipe marca
 * conscientemente.
 */
export const defaultSelection = (candidates: DjenCandidate[]) =>
  new Set(
    candidates
      .filter((candidate) => candidate.confianca === 'exata')
      .map((candidate) => candidateKey(candidate)),
  );

export const candidateKey = (candidate: DjenCandidate) =>
  `${candidate.oab.numero}${candidate.oab.sufixo}/${candidate.oab.uf}`;

/**
 * Uma linha por registro encontrado no cadastro de advogado: registro, nome
 * no DJEN e por que ele apareceu. Nome diferente vira aviso, porque pode ser
 * outra pessoa e traria as intimações dela.
 */
export function candidateSummary(candidate: DjenCandidate) {
  const publications = `${candidate.comunicacoes} ${candidate.comunicacoes === 1 ? 'publicação' : 'publicações'} no último ano`;
  const reason =
    candidate.confianca === 'exata'
      ? 'Número informado'
      : candidate.confianca === 'provavel'
        ? candidate.oab.sufixo
          ? `Mesmo nome, com sufixo ${candidate.oab.sufixo}`
          : 'Mesmo nome'
        : 'Nome diferente — pode ser outra pessoa';
  return {
    key: candidateKey(candidate),
    name: candidate.nomes.join(' / ') || 'Nome não informado no DJEN',
    detail: `${reason} · ${publications}`,
    warning: candidate.confianca === 'verificar',
  };
}

const errorLabels: Record<string, string> = {
  DJEN_INDISPONIVEL: 'DJEN indisponível',
  DJEN_VARREDURA_INCOMPLETA: 'Resposta incompleta do DJEN',
  DJEN_RESPOSTA_INESPERADA: 'Resposta inesperada do DJEN',
  SWEEP_ABORTED: 'Consulta interrompida',
  LEASE_LOST: 'Consulta interrompida',
};

export function sweepStatus(lawyer: DjenLawyer): {
  label: string;
  tone: StatusTone;
} {
  if (!lawyer.oabs.length)
    return { label: 'Sem OAB vinculada', tone: 'neutral' };
  if (lawyer.last_error_code)
    return {
      label: `Falha na última consulta: ${errorLabels[lawyer.last_error_code] ?? lawyer.last_error_code}`,
      tone: 'danger',
    };
  if (!lawyer.last_success_at)
    return { label: 'Aguardando primeira consulta', tone: 'info' };
  return {
    label: `Consultado em ${new Date(lawyer.last_success_at).toLocaleString('pt-BR')}`,
    tone: 'success',
  };
}

const entities: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

/**
 * Tribunais mandam o inteiro teor com marcação (`<br />`, `<p>`). Exibimos
 * como texto: quebras viram linha e o resto das tags sai — nunca HTML cru.
 */
export function communicationText(content: string): string {
  return content
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(
      /&(nbsp|amp|lt|gt|quot|#39);/g,
      (entity) => entities[entity] ?? entity,
    )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function communicationTags(
  communication: DjenCommunication,
): { label: string; tone: StatusTone }[] {
  const tags: { label: string; tone: StatusTone }[] = [];
  if (!communication.active) tags.push({ label: 'Cancelada', tone: 'danger' });
  if (communication.baseline)
    tags.push({ label: 'Anterior ao vínculo da OAB', tone: 'neutral' });
  else if (!communication.acknowledged_at)
    tags.push({ label: 'Nova', tone: 'warning' });
  if (!communication.matched_oab)
    tags.push({ label: 'OAB fora da lista de advogados', tone: 'warning' });
  if (communication.medium === 'edital')
    tags.push({ label: 'Edital', tone: 'info' });
  return tags;
}

const lawyersIn = (lawyers: DjenLawyer[], userId: string) =>
  userId ? lawyers.filter((lawyer) => lawyer.id === userId) : lawyers;

/**
 * As duas visões da lista, com rótulo explícito no lugar da antiga caixa
 * "Só novas sem ciência". O total de novas vem do servidor (`pending`), não
 * da página carregada, então não é limitado pelo tamanho da lista.
 */
export function communicationViews(lawyers: DjenLawyer[], userId: string) {
  const pending = lawyersIn(lawyers, userId).reduce(
    (total, lawyer) => total + (lawyer.pending ?? 0),
    0,
  );
  return [
    { label: `Aguardando ciência (${pending})`, pendingOnly: true },
    { label: 'Todas as comunicações', pendingOnly: false },
  ];
}

/** Há OAB com a primeira consulta feita, ou seja, comunicações anteriores ao vínculo. */
export const hasPriorCommunications = (lawyers: DjenLawyer[], userId: string) =>
  lawyersIn(lawyers, userId).some((lawyer) =>
    lawyer.oabs.some((oab) => oab.baselineAt !== null),
  );
