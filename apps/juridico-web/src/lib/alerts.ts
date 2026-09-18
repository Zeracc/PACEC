// Indicador de alertas não lidos no item Alertas do menu. A contagem sai de
// GET /notifications (a mesma lista da tela Alertas), que traz os 50 alertas
// mais recentes do usuário.
export const ALERTS_LIST_LIMIT = 50;

// Disparado pela tela Alertas depois de marcar um alerta como lido, para o
// menu atualizar a contagem sem esperar a próxima verificação.
export const ALERTS_CHANGED_EVENT = 'pacec:alerts-changed';

export function unreadAlerts(items: { readAt: string | null }[]): number {
  return items.filter((item) => !item.readAt).length;
}

export function alertBadge(
  unread: number,
): { text: string; label: string } | null {
  if (unread <= 0) return null;
  const amount =
    unread >= ALERTS_LIST_LIMIT ? `${ALERTS_LIST_LIMIT} ou mais` : `${unread}`;
  return {
    text: unread > 9 ? '9+' : `${unread}`,
    label: `Alertas, ${amount} ${unread === 1 ? 'não lido' : 'não lidos'}`,
  };
}
