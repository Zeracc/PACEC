// O Jurídico não tem página de detalhe do lead (a do Contábil traz proposta,
// pagamento e documentos, que não existem aqui). Clicar num lead em Clientes
// ou no Funil abre a conversa dele, onde ficam as mensagens e os dados do
// lead ao lado. Só o id vai na URL, nunca nome ou telefone.
export function leadConversationHref(leadId: string) {
  return `/conversations?lead=${encodeURIComponent(leadId)}`;
}

export const leadQueryParameter = 'lead';

// Conversa mais recente do lead: `GET /leads/:id` devolve as conversas
// ordenadas por última mensagem.
export function latestLeadConversationId(lead: {
  conversations?: { id: string }[];
}) {
  return lead.conversations?.[0]?.id ?? null;
}
