// Processos que cada contato já pode acompanhar, para a tela Clientes
// (GET /judicial/contacts/cases).

export type ContactCase = {
  contactId: string;
  caseId: string;
  processNumber: string;
  title: string;
};

/**
 * Agrupa por contato. Um contato pode acompanhar mais de um processo (ele é
 * parte em dois, por exemplo), e a mesma linha vem repetida da API, uma por
 * vínculo — a tela precisa da lista, não da contagem.
 */
export function casesByContact(rows: readonly ContactCase[]) {
  const grouped = new Map<string, ContactCase[]>();
  for (const row of rows) {
    const current = grouped.get(row.contactId);
    if (current) {
      if (!current.some((item) => item.caseId === row.caseId))
        current.push(row);
    } else grouped.set(row.contactId, [row]);
  }
  return grouped;
}
