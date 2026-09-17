import type { StatusTone } from './display-labels';

// Regras de exibição das intimações do DJEN na tela do processo. Ver
// docs/entregas/006-juridico-intimacao-processo.md.

export type CaseIntimation = {
  djen_id: string;
  communication_id: string;
  tribunal: string;
  court_unit: string;
  process_number: string;
  communication_type: string;
  medium: 'diario' | 'edital' | 'desconhecido';
  available_on: string;
  content: string;
  link: string | null;
  active: boolean;
  /** Alguma OAB do escritório consta na lista de advogados da comunicação. */
  matched: boolean;
  pending: boolean;
  lawyer_names: string;
  acknowledged_at: string | null;
  acknowledged_by_name: string | null;
  query_status: string | null;
  query_error_code: string | null;
  query_baseline: boolean | null;
  added_movements: { occurredAt: string; description: string }[] | null;
  notice_id: string | null;
  notice_status: string | null;
  notice_failure_code: string | null;
  notice_created_at: string | null;
  notice_contact_name: string | null;
  notice_approved_by_name: string | null;
  notice_summary: string | null;
  summary_released_at: string | null;
  summary_status: string | null;
  headline: string;
  movement: string;
  action: string;
  draft: string;
};

export type Tagged = { label: string; tone: StatusTone };

/**
 * Situação da consulta ao tribunal disparada pela intimação. Falha nunca é
 * apresentada como ausência de novidade.
 */
export function intimationQueryStatus(item: CaseIntimation): Tagged & {
  detail?: string;
} {
  switch (item.query_status) {
    case null:
      return {
        label: 'Consulta ao tribunal não solicitada',
        tone: 'neutral',
        detail:
          'O processo não tinha contato autorizado quando a intimação chegou.',
      };
    case 'PENDING':
    case 'PROCESSING':
      return { label: 'Consultando o tribunal', tone: 'info' };
    case 'FAILED':
      return {
        label: 'A consulta ao tribunal falhou',
        tone: 'danger',
        detail:
          'Isso não significa ausência de novidades. Use "Tentar novamente" na consulta que falhou, em Consultas, ou abra o processo no tribunal.',
      };
    case 'CANCELED':
      return {
        label: 'Consulta cancelada (acesso revogado)',
        tone: 'warning',
      };
    default: {
      if (item.query_baseline)
        return {
          label: 'Consulta concluída — primeira coleta do processo',
          tone: 'success',
          detail:
            'Sem coleta anterior para comparar: veja as movimentações em Consultas.',
        };
      const count = item.added_movements?.length ?? 0;
      return {
        label:
          count === 0
            ? 'Consulta concluída — sem movimentação nova no tribunal'
            : `Consulta concluída — ${count} ${count === 1 ? 'movimentação nova' : 'movimentações novas'}`,
        tone: 'success',
      };
    }
  }
}

const deliveryLabels: Record<string, Tagged> = {
  PENDING: { label: 'na fila de envio', tone: 'info' },
  SENDING: { label: 'enviando', tone: 'info' },
  ACCEPTED: { label: 'enviado', tone: 'success' },
  SENT: { label: 'enviado', tone: 'success' },
  DELIVERED: { label: 'entregue', tone: 'success' },
  READ: { label: 'lido', tone: 'success' },
  FAILED: { label: 'falhou', tone: 'danger' },
  UNKNOWN: {
    label: 'envio incerto — não é repetido automaticamente',
    tone: 'warning',
  },
  BLOCKED: {
    label: 'bloqueado — o WhatsApp exige template aprovado',
    tone: 'danger',
  },
  CANCELED: {
    label: 'cancelado — acesso revogado ou cliente saiu',
    tone: 'danger',
  },
};

/** Onde está a comunicação com o cliente, em uma linha. */
export function intimationDecision(item: CaseIntimation): Tagged | null {
  if (item.notice_status) {
    const notice = deliveryLabels[item.notice_status] ?? {
      label: item.notice_status,
      tone: 'neutral' as const,
    };
    if (item.summary_released_at)
      return {
        label: `Cliente pediu o resumo; resumo ${(deliveryLabels[item.summary_status ?? ''] ?? notice).label}`,
        tone: (deliveryLabels[item.summary_status ?? ''] ?? notice).tone,
      };
    return {
      label: `Aviso ao cliente ${notice.label}${notice.tone === 'success' ? ' — aguardando o cliente responder VER' : ''}`,
      tone: notice.tone,
    };
  }
  if (!item.pending)
    return {
      label: `Sem comunicação ao cliente — ciência de ${item.acknowledged_by_name ?? '—'}`,
      tone: 'neutral',
    };
  return null;
}

/**
 * Situação da intimação no topo do cartão, para o advogado saber de relance
 * se ainda precisa decidir. O detalhe fica no bloco "Comunicação ao cliente".
 */
export function intimationStage(item: CaseIntimation): Tagged {
  switch (item.notice_status) {
    case null:
      return item.pending
        ? { label: 'Aguardando sua decisão', tone: 'warning' }
        : { label: 'Não comunicada ao cliente', tone: 'neutral' };
    case 'PENDING':
    case 'SENDING':
      return { label: 'Aviso na fila de envio', tone: 'info' };
    case 'UNKNOWN':
      return { label: 'Envio do aviso incerto', tone: 'warning' };
    case 'FAILED':
    case 'BLOCKED':
    case 'CANCELED':
      return { label: 'Aviso não entregue', tone: 'danger' };
    default:
      return { label: 'Cliente avisado', tone: 'success' };
  }
}

/** Aviso novo só quando não há outro em andamento para a mesma intimação. */
export const canNotify = (item: CaseIntimation) =>
  !item.notice_status ||
  ['FAILED', 'BLOCKED', 'CANCELED'].includes(item.notice_status);
