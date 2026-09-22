/**
 * De quanto em quanto tempo a tela de Conversas se atualiza sozinha.
 *
 * A mensagem enviada pelo painel nasce "Na fila" e só vira "Enviada" quando o
 * worker a entrega, o que leva poucos segundos. Com o ciclo antigo, de 10
 * segundos, parecia que a tela não atualizava: quem trocava de conversa e
 * voltava via o estado novo na hora, porque isso força uma busca.
 */
export const REFRESH_AGUARDANDO_MS = 2_000;
export const REFRESH_PADRAO_MS = 5_000;

export function refreshIntervalMs(
  messages: { status?: string }[] | undefined,
): number {
  return messages?.some((message) => message.status === 'QUEUED')
    ? REFRESH_AGUARDANDO_MS
    : REFRESH_PADRAO_MS;
}
