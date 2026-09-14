export type StatusTone = 'neutral' | 'info' | 'warning' | 'success' | 'danger';

const leadStatusLabels: Record<string, string> = {
  NEW: 'Novo',
  QUALIFYING: 'Em qualificação',
  QUALIFIED: 'Qualificado',
  NURTURING: 'Em acompanhamento',
  PROPOSAL: 'Proposta enviada',
  NEGOTIATION: 'Em negociação',
  WON: 'Ganho',
  LOST: 'Perdido',
};

const leadStatusTones: Record<string, StatusTone> = {
  NEW: 'info',
  QUALIFYING: 'warning',
  QUALIFIED: 'success',
  NURTURING: 'warning',
  PROPOSAL: 'info',
  NEGOTIATION: 'warning',
  WON: 'success',
  LOST: 'danger',
};

const automationLabels: Record<string, string> = {
  NEW: 'Nova conversa',
  ACTIVE: 'Automação ativa',
  PAUSED: 'Automação pausada',
  WAITING_HUMAN: 'Aguardando atendimento',
  WAITING_CONTACT: 'Aguardando contato',
  HUMAN: 'Atendimento humano',
  CLOSED: 'Conversa encerrada',
  AWAITING_ACTIVITY: 'Aguardando atividade',
  AWAITING_CITY: 'Aguardando cidade',
  AWAITING_CONFIRMATION: 'Aguardando confirmação',
  AWAITING_CORRECTION: 'Aguardando correção',
  AWAITING_DEADLINE: 'Aguardando prazo',
  AWAITING_EMPLOYEES: 'Aguardando equipe',
  AWAITING_MEETING_SLOT: 'Aguardando horário',
  AWAITING_NAME: 'Aguardando nome',
  AWAITING_NOTES: 'Aguardando observações',
  AWAITING_PARTNERS: 'Aguardando sócios',
  AWAITING_REVENUE: 'Aguardando faturamento',
  AWAITING_SERVICE: 'Aguardando serviço',
  AWAITING_STATE_REGION: 'Aguardando região',
  AWAITING_STATE: 'Aguardando estado',
  MEETING_REQUIRED: 'Reunião necessária',
  MEETING_SCHEDULED: 'Reunião agendada',
  MEETING_CANCELED: 'Reunião cancelada',
};

const automationTones: Record<string, StatusTone> = {
  NEW: 'info',
  ACTIVE: 'success',
  PAUSED: 'neutral',
  WAITING_HUMAN: 'warning',
  WAITING_CONTACT: 'info',
  HUMAN: 'info',
  CLOSED: 'neutral',
  MEETING_REQUIRED: 'warning',
  MEETING_SCHEDULED: 'success',
  MEETING_CANCELED: 'danger',
};

const messageStatusLabels: Record<string, string> = {
  PENDING: 'Enviando',
  QUEUED: 'Na fila',
  SENT: 'Enviada',
  DELIVERED: 'Entregue',
  READ: 'Lida',
  RECEIVED: 'Recebida',
  FAILED: 'Falhou',
};

// Origens gravadas pelo webhook quando o próprio contato autoriza (ver
// recordInboundConsent na API). As demais são texto livre digitado pelo
// atendente no registro manual e aparecem exatamente como foram escritas.
const whatsappConsentSourceLabels: Record<string, string> = {
  WHATSAPP_USER_INITIATED: 'contato iniciou a conversa',
  WHATSAPP_EXPLICIT_REOPT_IN: 'contato reautorizou por mensagem',
};

function humanize(value: string) {
  const normalized = value.toLowerCase().replaceAll('_', ' ');
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export function getLeadStatus(status: string) {
  return {
    label: leadStatusLabels[status] ?? humanize(status),
    tone: leadStatusTones[status] ?? 'neutral',
  };
}

export function getAutomationStatus(status: string) {
  return {
    label: automationLabels[status] ?? humanize(status),
    tone: automationTones[status] ?? 'neutral',
  };
}

export function getMessageStatusLabel(status: string) {
  return messageStatusLabels[status] ?? humanize(status);
}

export function getWhatsAppConsentSourceLabel(source: string) {
  return whatsappConsentSourceLabels[source] ?? source;
}
