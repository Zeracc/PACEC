import { randomUUID } from 'node:crypto';

/**
 * Resposta digitada por uma pessoa na tela Conversas.
 *
 * Antes ela ia para a `OutboxMessage`, a fila do worker do Contábil, que não
 * roda no Jurídico: a mensagem ficava `QUEUED` para sempre e o cliente nunca
 * recebia (docs/problemas-recorrentes.md, item 14). Agora entra na mesma fila
 * das respostas automáticas, `judicial.deliveries`, que o worker do Jurídico
 * consome revalidando opt-out, janela de 24 horas e circuit breaker antes de
 * enviar (guardrails 3.5).
 *
 * Devolve o SQL em vez de executá-lo: quem chama é o CRM, que grava a
 * `Message` e a entrega **na mesma transação**. Se a entrega falhasse depois
 * do commit da mensagem, ela voltaria a ficar parada para sempre.
 */
export function panelReplyDelivery(input: {
  organizationId: string;
  /** `externalInstanceId` da conexão: é por ele que o worker busca a fila. */
  instanceExternalId: string;
  phone: string;
  text: string;
  /** `Message` já criada na conversa; é esta linha que o envio atualiza. */
  crmMessageId: string;
  /** Quem clicou em enviar. Fica na entrega para a auditoria. */
  approvedByUserId: string;
}): { sql: string; values: unknown[] } {
  return {
    sql: `INSERT INTO judicial.deliveries
            (id,organization_id,inbound_id,instance_id,phone,grant_id,query_id,
             message,kind,approved_by,crm_message_id)
          VALUES($1,$2,NULL,$3,$4,NULL,NULL,$5,'PANEL_REPLY',$6,$7)`,
    values: [
      randomUUID(),
      input.organizationId,
      input.instanceExternalId,
      input.phone,
      input.text,
      input.approvedByUserId,
      input.crmMessageId,
    ],
  };
}

/**
 * Devolve à fila uma resposta do painel que falhou, a partir do "tentar de
 * novo" da conversa.
 *
 * Só falha confirmada (`FAILED`) ou bloqueio por template (`BLOCKED`). Envio
 * incerto (`UNKNOWN`) fica de fora: pode ter chegado ao cliente, e repeti-lo
 * sozinho é proibido (guardrails 3.4). O worker revalida opt-out, janela de
 * 24 horas e circuit breaker antes de tentar de novo.
 */
export function panelReplyRetry(input: {
  organizationId: string;
  crmMessageId: string;
}): { sql: string; values: unknown[] } {
  return {
    sql: `UPDATE judicial.deliveries
             SET status='PENDING', started_at=NULL, finished_at=NULL,
                 failure_code=NULL, provider_message_id=NULL
           WHERE organization_id=$1 AND crm_message_id=$2
             AND kind='PANEL_REPLY' AND status IN ('FAILED','BLOCKED')
          RETURNING id`,
    values: [input.organizationId, input.crmMessageId],
  };
}
