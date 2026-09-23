import type { Message } from './types';

/**
 * Se a tela deve oferecer "Tentar novamente" numa mensagem que falhou.
 *
 * O reenvio da fila do Jurídico só aceita resposta digitada por pessoa
 * (`judicial.deliveries.kind='PANEL_REPLY'`, ver `panelReplyRetry`). Numa
 * resposta automática — menu, resumo de consulta, aviso de intimação — o
 * clique sempre volta com `Failed message is not available for retry.`
 *
 * Quem escreveu é o que distingue as duas: a resposta do painel guarda o
 * usuário em `createdByUser`; a automática, não. Achado 3 da homologação.
 */
export function podeReenviarMensagem(
  message: Pick<Message, 'direction' | 'status' | 'createdByUser'>,
) {
  return (
    message.direction === 'OUTBOUND' &&
    message.status === 'FAILED' &&
    Boolean(message.createdByUser)
  );
}
