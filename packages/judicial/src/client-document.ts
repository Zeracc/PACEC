// Documento do cliente sem WhatsApp (entrega 010). Identifica o cliente no
// escritório; nunca concede acesso a quem escreve pelo WhatsApp.

export const CLIENT_DOCUMENT_TYPES = ['CPF', 'RG'] as const;
export type ClientDocumentType = (typeof CLIENT_DOCUMENT_TYPES)[number];

function validCpf(digits: string) {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i++)
      sum += Number(digits[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return (rest === 10 ? 0 : rest) === Number(digits[length]);
  };
  return check(9) && check(10);
}

/**
 * Forma guardada no banco: CPF só com os 11 dígitos (com dígitos
 * verificadores conferidos); RG sem pontuação, em maiúsculas. RG não tem
 * formato nacional, então só o tamanho é conferido. `null` quando inválido.
 */
export function normalizeClientDocument(
  type: ClientDocumentType,
  value: string,
): string | null {
  if (type === 'CPF') {
    const digits = value.replace(/\D/g, '');
    return validCpf(digits) ? digits : null;
  }
  const rg = value.toUpperCase().replace(/[^0-9A-Z]/g, '');
  return /^[0-9A-Z]{4,14}$/.test(rg) && /\d/.test(rg) ? rg : null;
}
