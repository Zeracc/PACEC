// Extração de texto via OCR para documentos do processo judicial que o
// tribunal NÃO serve como página HTML de texto selecionável (PDF
// escaneado, imagem). Compartilhado entre TjmgCollector (PJe) e
// EprocCollector (eproc) — os dois têm exatamente o mesmo problema: a
// maioria dos documentos vem como HTML renderizado (innerText já resolve
// isso, com melhor fidelidade do que OCR), mas processos mais antigos ou
// petições/anexos digitalizados às vezes só existem como PDF/imagem
// verdadeiros. Sem isso, um único documento assim faz a coleta inteira
// falhar (INCOMPLETE_DOCUMENTS) mesmo com o resto do processo saudável.
//
// Reaproveita o MESMO serviço HTTP autohospedado de PaddleOCR que o PACEC
// Contábil já usa pro OCR de documentos (docker-compose.yml, serviço
// "ocr") e que packages/pacec-eproc-collector/src/ocr.ts já usa pro
// captcha do eproc — mesmo padrão de chamada (multipart/form-data, Bearer
// token, timeout via AbortSignal.timeout), mas SEM truncar o resultado a 4
// caracteres: aqui o texto completo do documento é o que interessa.
//
// Timeout próprio (PADDLEOCR_DOCUMENT_TIMEOUT_MS, não
// PADDLEOCR_TIMEOUT_MS) porque um documento pode ter várias páginas — o
// mesmo serviço, pro captcha, usa um timeout bem mais curto por ser uma
// imagem de 4 caracteres.
const PADDLEOCR_DOCUMENT_TIMEOUT_MS_PADRAO = 600_000;

export type ResultadoOcrDocumento = {
  text: string;
  confidence: number | null;
  pages: number;
};

type RespostaPaddleOcr = {
  provider?: string;
  text?: string;
  confidence?: number | null;
  pages?: number;
};

const TIPOS_SUPORTADOS = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

// true só para os tipos que o próprio serviço PaddleOCR aceita (ver
// apps/ocr/app/main.py, SUPPORTED_TYPES) — chamar o serviço com outra
// coisa (ex. um redirect pra HTML de erro disfarçado de content-type
// genérico) só desperdiçaria uma chamada de rede fadada a um 415.
export function tipoSuportadoPeloOcr(mimeType: string | null): boolean {
  if (!mimeType) return false;
  return TIPOS_SUPORTADOS.has(mimeType.split(';')[0]!.trim().toLowerCase());
}

function configuracaoPaddleOcr(): {
  apiUrl: string;
  apiToken: string;
  timeoutMs: number;
} {
  const apiUrl = process.env.PADDLEOCR_API_URL;
  const apiToken = process.env.PADDLEOCR_API_TOKEN;
  if (!apiUrl || !apiToken) {
    throw new Error('DOCUMENT_OCR_NAO_CONFIGURADO');
  }
  const timeoutMs =
    Number(process.env.PADDLEOCR_DOCUMENT_TIMEOUT_MS) ||
    PADDLEOCR_DOCUMENT_TIMEOUT_MS_PADRAO;
  return { apiUrl, apiToken, timeoutMs };
}

// Erros de infraestrutura (serviço fora do ar, timeout, resposta inválida,
// tipo não suportado) lançam Error('DOCUMENT_OCR_INDISPONIVEL') — mesma
// convenção de mensagem-é-código que o resto do monorepo de judicial usa
// (ver packages/tjmg-collector). Quem chama decide se isso aborta a
// coleta inteira (hoje, sim — nenhum coletor tem fallback pra "documento
// parcialmente lido").
export async function extrairTextoDocumentoViaOcr(
  conteudo: Buffer,
  mimeType: string,
  requestId: string,
): Promise<ResultadoOcrDocumento> {
  if (!tipoSuportadoPeloOcr(mimeType)) {
    throw new Error('DOCUMENT_OCR_TIPO_NAO_SUPORTADO');
  }
  const { apiUrl, apiToken, timeoutMs } = configuracaoPaddleOcr();

  const form = new FormData();
  form.set(
    'file',
    new Blob([new Uint8Array(conteudo)], { type: mimeType }),
    `documento${mimeType === 'application/pdf' ? '.pdf' : ''}`,
  );

  let resposta: Response;
  try {
    resposta = await fetch(`${apiUrl.replace(/\/$/, '')}/v1/ocr`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiToken}`,
        'x-ocr-request-id': requestId,
      },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error('DOCUMENT_OCR_INDISPONIVEL');
  }

  const corpo = (await resposta
    .json()
    .catch(() => null)) as RespostaPaddleOcr | null;
  if (!resposta.ok || !corpo || typeof corpo.text !== 'string') {
    throw new Error('DOCUMENT_OCR_INDISPONIVEL');
  }

  return {
    text: corpo.text,
    confidence: typeof corpo.confidence === 'number' ? corpo.confidence : null,
    pages: corpo.pages ?? 1,
  };
}
