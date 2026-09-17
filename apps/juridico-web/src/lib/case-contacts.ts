// Regras de exibição de contatos e consultas na tela do processo (entrega
// 010). O banco guarda o histórico inteiro; a tela mostra só o que pede ação.

export type CaseGrant = {
  id: string;
  name: string;
  /** Nulo quando o cliente não tem WhatsApp: vínculo só para consulta. */
  verified_phone: string | null;
  client_document_type: 'CPF' | 'RG' | null;
  client_document: string | null;
};

export type CaseQuery = {
  id: string;
  status: string;
  created_at: string;
  error_code: string | null;
};

/** O cliente tem número para receber aviso e resumo pelo WhatsApp. */
export const hasWhatsApp = (
  grant: CaseGrant,
): grant is CaseGrant & { verified_phone: string } =>
  Boolean(grant.verified_phone);

/** CPF com máscara; RG como foi guardado. */
export function formatClientDocument(grant: CaseGrant) {
  if (!grant.client_document_type || !grant.client_document) return null;
  const value =
    grant.client_document_type === 'CPF' &&
    /^\d{11}$/.test(grant.client_document)
      ? grant.client_document.replace(
          /^(\d{3})(\d{3})(\d{3})(\d{2})$/,
          '$1.$2.$3-$4',
        )
      : grant.client_document;
  return `${grant.client_document_type} ${value}`;
}

/**
 * Consultas que aparecem na tela: as que estão na fila ou rodando e a falha
 * mais recente, para tentar de novo. Concluída e cancelada somem; falha
 * superada por uma consulta concluída depois dela também.
 */
export function visibleQueries(queries: CaseQuery[]) {
  const newestFirst = [...queries].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
  const running = newestFirst.filter((q) =>
    ['PENDING', 'PROCESSING'].includes(q.status),
  );
  const settled = newestFirst.find((q) =>
    ['COMPLETED', 'FAILED'].includes(q.status),
  );
  return settled?.status === 'FAILED' ? [...running, settled] : running;
}
