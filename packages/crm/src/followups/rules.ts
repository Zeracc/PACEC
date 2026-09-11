export const followUpRules = {
  appointmentReminders: [
    { hoursBefore: 24, label: 'amanhã' },
    { hoursBefore: 1, label: 'em cerca de 1 hora' },
  ],
  qualificationAbandoned: {
    purpose: 'QUALIFICATION_ABANDONED',
    delayMinutes: 24 * 60,
    content:
      'Podemos continuar sua qualificação de onde paramos. Responda à última pergunta quando puder.',
  },
  appointmentNoShow: {
    purpose: 'APPOINTMENT_NO_SHOW',
    delayMinutes: 24 * 60,
    content:
      'Sentimos sua falta na reunião. Responda esta mensagem para escolhermos um novo horário.',
  },
  proposalPending: {
    purpose: 'PROPOSAL_PENDING',
    delayMinutes: 48 * 60,
    content:
      'Olá! Ficou alguma dúvida sobre a proposta que enviamos? Posso ajudar.',
  },
  paymentPending: {
    purpose: 'PAYMENT_PENDING',
    delayMinutes: 48 * 60,
    content:
      'Seu processo está quase pronto para começar. Se precisar de ajuda com o pagamento, responda esta mensagem.',
  },
  documentPending: {
    purpose: 'DOCUMENT_PENDING',
    delayMinutes: 48 * 60,
    content: (documentName: string) =>
      `Lembrete: ainda precisamos de ${documentName} para continuar seu processo.`,
  },
  documentRejected: {
    purpose: 'DOCUMENT_REJECTED',
    delayMinutes: 24 * 60,
    content: (documentName: string) =>
      `Precisamos de um novo envio de ${documentName}. Consulte o motivo informado pela equipe e envie um arquivo corrigido.`,
  },
  processAnalysisStalled: {
    purpose: 'PROCESS_STALLED',
    delayMinutes: 24 * 60,
    content:
      'Seu documento continua em análise pela equipe. Não é necessário reenviar o arquivo; avisaremos assim que a revisão terminar.',
  },
  readyWithoutResponsible: {
    purpose: 'READY_WITHOUT_RESPONSIBLE',
    delayMinutes: 60,
  },
} as const;

export function scheduleAfter(delayMinutes: number, now = new Date()) {
  return new Date(now.getTime() + delayMinutes * 60_000);
}

export function configuredFollowUpDelay(
  settings: unknown,
  purpose: string,
  fallback: number,
) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return fallback;
  }
  const value = (settings as Record<string, unknown>)[purpose];
  return Number.isInteger(value) &&
    Number(value) >= 15 &&
    Number(value) <= 43_200
    ? Number(value)
    : fallback;
}
