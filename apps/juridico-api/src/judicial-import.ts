// Parser de importação em lote de processos (CSV) — sem dependência
// externa: o formato é simples o bastante (4 colunas) pra não justificar
// puxar uma lib de parsing CSV inteira. Trata a pegadinha mais comum de
// planilha brasileira: o Excel em locale pt-BR exporta CSV com ";" como
// separador (porque "," já é o separador decimal), não "," — detecta pelo
// delimitador mais frequente na primeira linha em vez de assumir um só.
//
// clientName/clientPhone vêm sempre, mesmo vazios — um processo sem
// cliente vinculado não serve pra nada (mesma regra do cadastro avulso),
// então uma linha sem essas duas colunas precisa aparecer como falha
// explícita pro escritório corrigir, não desaparecer silenciosamente.
export type ImportedCaseRow = {
  number: string;
  title: string;
  clientName: string;
  clientPhone: string;
};

const CNJ_REGEX = /^\d{7}-\d{2}\.\d{4}\.8\.13\.\d{4}$/;

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

// Aceita header opcional (qualquer texto que não pareça um número CNJ na
// primeira célula da primeira linha) — assim tanto
// "0000000-00.0000.8.13.0000,Nome,Cliente,+5531999999999" quanto
// "numero,titulo,cliente,whatsapp\n0000000-00.0000.8.13.0000,..." funcionam
// sem configuração. Linhas sem número ou título são descartadas
// silenciosamente aqui (lixo estrutural, não dá pra reportar como falha de
// um processo que nem chegou a existir); nome/telefone do cliente vêm como
// vieram, mesmo vazios — a validação de conteúdo (formato do número,
// cliente incompleto, telefone inválido) acontece no import de verdade
// (ver judicial.controller.ts + JudicialStore.importCases), não aqui, este
// parser só separa colunas.
export function parseCasesCsv(text: string): ImportedCaseRow[] {
  const lines = text
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim().length > 0);
  if (!lines.length) return [];

  const firstLine = lines[0]!;
  const semicolons = (firstLine.match(/;/g) ?? []).length;
  const commas = (firstLine.match(/,/g) ?? []).length;
  const delimiter = semicolons >= commas ? ';' : ',';

  let rows = lines.map((line) => splitCsvLine(line, delimiter));
  if (rows.length && !CNJ_REGEX.test(rows[0]?.[0] ?? '')) rows = rows.slice(1);

  return rows
    .filter((cells) => (cells[0] ?? '').trim() && (cells[1] ?? '').trim())
    .map((cells) => ({
      number: cells[0]!.trim(),
      title: cells[1]!.trim(),
      clientName: (cells[2] ?? '').trim(),
      clientPhone: (cells[3] ?? '').trim(),
    }));
}
