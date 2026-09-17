// A Meta entrega o celular brasileiro sem o nono dígito (wa_id
// "55DD8XXXXXXX"), enquanto o cadastro feito pelo painel guarda o número
// completo ("+55DD9XXXXXXXX"). É a mesma linha: sem reconhecer isso, o
// escritório aprova o vínculo num "Contact" e a mensagem chega por outro —
// a consulta pelo WhatsApp nunca é autorizada e o cliente aparece duas
// vezes no CRM.
//
// Retorna todas as formas em que o mesmo telefone pode estar gravado,
// sempre com o valor recebido em primeiro lugar. Número fora do padrão
// brasileiro (ou fixo, que nunca ganhou o nono dígito) não tem variante.
export function contactPhoneVariants(phone: string): string[] {
  const match = /^\+55(\d{2})(\d{8,9})$/.exec(phone);
  if (!match) return [phone];
  const [, area, local] = match;
  if (local.length === 9 && local.startsWith('9'))
    return [phone, `+55${area}${local.slice(1)}`];
  // Celular de oito dígitos começa em 6..9; 2..5 é fixo.
  if (local.length === 8 && /^[6-9]/.test(local))
    return [phone, `+55${area}9${local}`];
  return [phone];
}
