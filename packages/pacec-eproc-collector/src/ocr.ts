import { JudicialCollectorError } from './errors.js';

// Reconhecimento do captcha visual do eproc via PaddleOCR — o mesmo
// serviço autohospedado (apps/ocr, container "ocr" do docker-compose.yml)
// que já roda pro OCR de documentos do PACEC Contábil. O jurídico é um
// deploy separado (banco e apps próprios), mas aponta pro MESMO container
// em vez de subir uma instância dedicada — decisão consciente pra
// reaproveitar a infra existente em vez de duplicar um serviço que já
// funciona.
//
// Substitui a abordagem anterior por Tesseract local (WASM): validado ao
// vivo contra 12 amostras reais do captcha do eproc, o Tesseract acertava
// só ~15-20% por tentativa isolada — baixo demais mesmo com o mecanismo de
// retry (ver resolverCaptchaEproc). Segue o mesmo padrão HTTP do cliente
// de referência (apps/worker/src/ocr.provider.ts, PaddleOcrProvider):
// multipart/form-data com Blob, Bearer token, timeout via
// AbortSignal.timeout. Não reaproveita a classe em si porque ela é
// modelada pro fluxo de revisão de documentos do Contábil (campos tipo
// CPF/CNPJ, requiresHumanReview) — aqui só interessa o texto bruto
// reconhecido.
const PADDLEOCR_TIMEOUT_MS_PADRAO = 20_000;

export type ResultadoOcr = { codigo: string; textoBruto: string };

type RespostaPaddleOcr = {
  provider?: string;
  text?: string;
  confidence?: number | null;
};

function configuracaoPaddleOcr(): {
  apiUrl: string;
  apiToken: string;
  timeoutMs: number;
} {
  const apiUrl = process.env.PADDLEOCR_API_URL;
  const apiToken = process.env.PADDLEOCR_API_TOKEN;
  if (!apiUrl || !apiToken) {
    throw new JudicialCollectorError(
      'EPROC_CAPTCHA_OCR_NAO_CONFIGURADO',
      'PADDLEOCR_API_URL e PADDLEOCR_API_TOKEN precisam estar definidos (.env.juridico) para resolver o captcha do eproc.',
    );
  }
  const timeoutMs =
    Number(process.env.PADDLEOCR_TIMEOUT_MS) || PADDLEOCR_TIMEOUT_MS_PADRAO;
  return { apiUrl, apiToken, timeoutMs };
}

// Retorna o palpite já normalizado (maiúsculas, só A-Z0-9, até 4
// caracteres — limite do campo #txtInfraCaptcha no eproc).
//
// Erros de infraestrutura (serviço fora do ar, timeout, resposta inválida)
// propagam como JudicialCollectorError('EPROC_CAPTCHA_OCR_INDISPONIVEL')
// e NÃO são tratados como "captcha ilegível" — deixa resolverCaptchaEproc
// falhar rápido em vez de gastar as tentativas todas recarregando a
// página contra um serviço que não vai responder de qualquer jeito. Só um
// texto vazio reconhecido com sucesso (imagem ruim, captcha difícil
// demais) cai no fluxo normal de "tenta de novo com captcha novo".
export async function reconhecerImagemCaptchaEproc(
  imagemPng: Buffer,
): Promise<ResultadoOcr> {
  const { apiUrl, apiToken, timeoutMs } = configuracaoPaddleOcr();

  const form = new FormData();
  form.set(
    'file',
    new Blob([new Uint8Array(imagemPng)], { type: 'image/png' }),
    'captcha.png',
  );

  let resposta: Response;
  try {
    resposta = await fetch(`${apiUrl.replace(/\/$/, '')}/v1/ocr`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiToken}`,
        'x-ocr-request-id': crypto.randomUUID(),
      },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const motivo =
      error instanceof Error && error.name === 'TimeoutError'
        ? 'timeout'
        : 'rede';
    throw new JudicialCollectorError(
      'EPROC_CAPTCHA_OCR_INDISPONIVEL',
      `Falha de ${motivo} chamando o PaddleOCR: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const corpo = (await resposta
    .json()
    .catch(() => null)) as RespostaPaddleOcr | null;
  if (!resposta.ok || !corpo || typeof corpo.text !== 'string') {
    throw new JudicialCollectorError(
      'EPROC_CAPTCHA_OCR_INDISPONIVEL',
      `PaddleOCR respondeu ${resposta.status} de forma inesperada.`,
    );
  }

  const bruto = corpo.text;
  const codigo = bruto
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
  return { codigo, textoBruto: bruto };
}
