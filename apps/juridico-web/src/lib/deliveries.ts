// Regras de reenvio das mensagens do WhatsApp jurídico. Quem decide é o
// backend (POST /judicial/deliveries/:id/retry); isto evita oferecer um
// botão que seria recusado e avisa quando o reenvio pode duplicar a
// mensagem para o cliente.

export type DeliveryRetry = {
  /** Reenviar faz sentido neste estado. */
  allowed: boolean;
  /** Pode já ter chegado ao cliente: exige confirmação de quem clica. */
  confirm: boolean;
  warning?: string;
};

const retryRules: Record<string, DeliveryRetry> = {
  // Nunca chegou ao provedor: faltou o template aprovado para falar fora
  // da janela de 24 horas.
  BLOCKED: {
    allowed: true,
    confirm: false,
    warning:
      'Cadastre o template aprovado em Configurações → Conectar WhatsApp antes de reenviar, senão bloqueia de novo.',
  },
  // O provedor recusou e informou o código: reenviar não duplica.
  FAILED: { allowed: true, confirm: false },
  // Pode ter sido entregue mesmo sem confirmação (guardrails 3.4: nunca é
  // repetido automaticamente).
  UNKNOWN: {
    allowed: true,
    confirm: true,
    warning:
      'O envio ficou incerto: o cliente pode já ter recebido. Confira a conversa no WhatsApp antes de reenviar.',
  },
};

export function deliveryRetry(status: string): DeliveryRetry {
  return retryRules[status] ?? { allowed: false, confirm: false };
}

export const deliveryKindLabels: Record<string, string> = {
  REPLY: 'Resposta ao cliente',
  CASE_UPDATE_NOTICE: 'Aviso de intimação',
  CASE_UPDATE_SUMMARY: 'Resumo do escritório',
};
