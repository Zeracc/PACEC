import { DjenError } from './errors.js';

/** As 27 seccionais da OAB (26 estados + DF). */
export const UFS_SECCIONAIS = [
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
] as const;

export type UfSeccional = (typeof UFS_SECCIONAIS)[number];

/**
 * Identidade do advogado dentro do DJEN.
 *
 * São TRÊS componentes, não dois — e ignorar qualquer um deles gera erro de
 * filtro medido contra a API real:
 *
 * 1. `numero` — não é único no Brasil. Numa medição de um mês, a consulta de
 *    um número sem UF devolveu 83 comunicações; com a UF do advogado, 82. A
 *    83ª era do TJSP, de outra pessoa inscrita com o mesmo número em SP.
 *
 * 2. `uf` — a seccional. Obrigatória, pelo motivo acima.
 *
 * 3. `sufixo` — a letra que alguns tribunais anexam ao número ("123456N").
 *    O filtro da API é comparação EXATA de string: `numeroOab=123456` **não**
 *    encontra `123456N`. Medido: 5,2% dos registros de advogado têm sufixo
 *    (68% no SEEU, 14% no TJSP). Na OAB medida, intimações do SEEU ficavam
 *    invisíveis na consulta só pelo número — e SEEU é execução penal, onde
 *    perder prazo custa liberdade de alguém.
 */
export type Oab = {
  numero: string;
  /** Letra anexada pelo tribunal ("N", "A", "RN", "-B"...). Vazio quando não há. */
  sufixo: string;
  uf: UfSeccional;
};

/**
 * Sufixos observados em campo (amostra de 14.158 registros de advogado, 10
 * tribunais, 16/09/2026), em ordem de frequência. Serve para SONDAR variantes
 * no cadastro — nunca para assumir que a variante é a mesma pessoa.
 */
export const SUFIXOS_OBSERVADOS = [
  'N',
  'RN',
  'A',
  'DN',
  'B',
  'D',
  'O',
  'E',
  '-A',
  '-B',
  '-D',
  '/O',
] as const;

const NUMERO_COM_SUFIXO = /^(\d{1,6})([A-Z]{0,2}|-[A-Z]|\/[A-Z])$/;

/**
 * Normaliza e valida uma OAB vinda do cadastro do advogado.
 *
 * Aceita as formas que um humano digita ("MG 123.456", "123456/mg",
 * "0123456", "123456N"). Zeros à esquerda somem: a API indexa `numero_oab`
 * como string sem padding, então "0123456" não casaria com nada.
 */
export function normalizarOab(entrada: {
  numero: string;
  uf: string;
  sufixo?: string;
}): Oab {
  const uf = String(entrada.uf ?? '')
    .trim()
    .toUpperCase();
  if (!ehUfSeccional(uf)) {
    // Vale insistir: a API responde 200 com count=0 para UF inexistente
    // (testado com ufOab=XX). Se deixássemos passar, uma UF digitada errada
    // no cadastro ficaria indistinguível de "nenhuma intimação hoje" — que é
    // exatamente o erro que faz o advogado perder prazo.
    throw new DjenError(
      'DJEN_UF_OAB_INVALIDA',
      `Seccional da OAB inválida: ${JSON.stringify(entrada.uf)}. Esperada uma de: ${UFS_SECCIONAIS.join(', ')}.`,
    );
  }

  let cru = String(entrada.numero ?? '')
    .toUpperCase()
    .replace(/[.\s]/g, '');

  // Formas humanas com a seccional junto: "MG123456" e "123456/MG". Só
  // remove quando são duas letras de uma UF real — "/O" é sufixo observado
  // em campo, não seccional. Seccional escrita que contradiz o campo `uf` é
  // erro: não há como saber qual das duas o usuário quis dizer.
  const prefixo = /^([A-Z]{2})(?=\d)/.exec(cru)?.[1];
  const final = /\/([A-Z]{2})$/.exec(cru)?.[1];
  for (const escrita of [prefixo, final]) {
    if (!escrita || !ehUfSeccional(escrita)) continue;
    if (escrita !== uf) {
      throw new DjenError(
        'DJEN_UF_OAB_INVALIDA',
        `A OAB ${JSON.stringify(entrada.numero)} indica a seccional ${escrita}, mas a seccional informada é ${uf}.`,
      );
    }
  }
  if (prefixo && ehUfSeccional(prefixo)) cru = cru.slice(2);
  if (final && ehUfSeccional(final)) cru = cru.slice(0, -3);

  const partes = /^0*(\d{1,6})(.*)$/.exec(cru);
  const sufixoEmbutido = partes?.[2] ?? '';
  const sufixoInformado = String(entrada.sufixo ?? '')
    .toUpperCase()
    .trim();
  // Nunca descartar um sufixo em silêncio: "123456N" com `sufixo: ''`
  // perdia o N e passava a consultar outra identidade.
  if (sufixoInformado && sufixoEmbutido && sufixoInformado !== sufixoEmbutido) {
    throw new DjenError(
      'DJEN_OAB_INVALIDA',
      `Sufixo divergente: o número ${JSON.stringify(entrada.numero)} traz "${sufixoEmbutido}" e o campo sufixo traz "${sufixoInformado}".`,
    );
  }
  const numero = partes?.[1] ?? '';
  const sufixo = sufixoInformado || sufixoEmbutido;

  if (!NUMERO_COM_SUFIXO.test(`${numero}${sufixo}`)) {
    throw new DjenError(
      'DJEN_OAB_INVALIDA',
      `Número de OAB inválido: ${JSON.stringify(entrada.numero)}. ` +
        `Esperado de 1 a 6 dígitos, com sufixo opcional (ex.: 123456 ou 123456N).`,
    );
  }

  return { numero, sufixo, uf };
}

export function ehUfSeccional(valor: string): valor is UfSeccional {
  return (UFS_SECCIONAIS as readonly string[]).includes(valor);
}

/** O que vai no parâmetro `numeroOab` da API — número + sufixo, sem a UF. */
export function paraParametroNumeroOab(oab: Oab): string {
  return `${oab.numero}${oab.sufixo}`;
}

/** Forma canônica para log, chave de cache e deduplicação: "123456N/MG". */
export function oabParaString(oab: Oab): string {
  return `${paraParametroNumeroOab(oab)}/${oab.uf}`;
}

/**
 * Compara a OAB de um advogado da resposta com uma identidade cadastrada.
 *
 * Comparação EXATA, sufixo incluído: `123456` e `123456N` são registros
 * distintos e podem ser pessoas distintas (medido: no DF, o mesmo número com e
 * sem o sufixo A pertencia a dois advogados diferentes).
 * Casar por prefixo aqui reintroduziria, por outra porta, o mesmo erro de
 * homônimo que a UF resolve.
 */
export function mesmaOab(a: { numero: string; uf: string }, b: Oab): boolean {
  const cru = String(a.numero ?? '')
    .toUpperCase()
    .trim();
  const numero = cru.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
  const sufixo = cru.replace(/^0*\d+/, '');
  return (
    numero === b.numero &&
    sufixo === b.sufixo &&
    String(a.uf ?? '').toUpperCase() === b.uf
  );
}

/** Alguma das identidades cadastradas bate com este registro de advogado? */
export function casaAlguma(
  a: { numero: string; uf: string },
  identidades: Oab[],
): Oab | null {
  return identidades.find((id) => mesmaOab(a, id)) ?? null;
}
