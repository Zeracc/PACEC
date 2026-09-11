import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Page } from 'playwright';

import { JudicialCollectorError } from './errors.js';
import { reconhecerImagemCaptchaEproc, type ResultadoOcr } from './ocr.js';

// JURIDICO_DEBUG_CAPTCHA=true salva a imagem do captcha (já
// pré-processada, do jeito que o OCR realmente vê) e o texto reconhecido
// em disco a cada tentativa — pra diagnosticar sem precisar adivinhar.
// Desligado por padrão (não deixa lixo no disco em produção). Falhas aqui
// nunca derrubam a coleta real — é só instrumentação.
const DEBUG_CAPTCHA = process.env.JURIDICO_DEBUG_CAPTCHA === 'true';
const DEBUG_DIR = join(process.cwd(), 'debug-captcha');

async function salvarDebugCaptcha(
  tentativa: number,
  imagemPng: Buffer,
  reconhecimento: ResultadoOcr,
): Promise<void> {
  if (!DEBUG_CAPTCHA) return;
  try {
    await mkdir(DEBUG_DIR, { recursive: true });
    const carimbo = `${Date.now()}-tentativa${tentativa}`;
    await writeFile(join(DEBUG_DIR, `${carimbo}.png`), imagemPng);
    await writeFile(
      join(DEBUG_DIR, `${carimbo}.json`),
      JSON.stringify(reconhecimento, null, 2),
    );
    console.log(`[debug-captcha] salvo em ${DEBUG_DIR}/${carimbo}.*`);
  } catch {
    // Debug nunca deve derrubar a coleta real.
  }
}

// A imagem visível do captcha vem embutida como data:image/png;base64 no
// próprio HTML (não é um <img src="URL">) — o elemento em si não tem id,
// mas o pai tem id="lblInfraCaptcha" (confirmado inspecionando a página
// real; NÃO confundir com #infraImgAudioCaptcha, que é só o ícone de
// alto-falante do modo acessível, 24x24, outro elemento).
//
// Escala 4x dentro do próprio navegador via canvas (a imagem original é
// pequena, ~137x45 — reconhecedores costumam se sair melhor com texto
// maior) sem o pré-processamento de preto-e-branco por brilho que existia
// aqui antes: aquele threshold foi desenhado especificamente pra separar
// texto preto sólido de linhas coloridas pro Tesseract; o PaddleOCR é um
// modelo de detecção/reconhecimento geral, treinado sobre imagens
// coloridas reais, e binarizar early perde informação de anti-aliasing
// que ele usa. Se a taxa de acerto contra captchas reais não for boa o
// suficiente, reavaliar pré-processamento aqui é o primeiro lugar pra
// mexer. Nenhuma função nomeada (const/function) dentro do callback —
// mesma armadilha do `__name` documentada em extraction.ts, que quebra
// qualquer `page.evaluate()` nesse worker.
async function pegarImagemCaptchaEproc(page: Page): Promise<Buffer> {
  const dataUrl = await page
    .locator('#lblInfraCaptcha img')
    .evaluate((img: HTMLImageElement) => {
      const escala = 4;
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth * escala;
      canvas.height = img.naturalHeight * escala;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    });

  if (!dataUrl) {
    throw new JudicialCollectorError(
      'EPROC_CAPTCHA_IMAGEM_INVALIDA',
      'Não consegui extrair/processar a imagem do captcha.',
    );
  }
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
}

// #txtInfraCaptcha só existe na tela de busca (com captcha certo OU
// errado); a tela de resultado não tem esse campo. NÃO use a ausência de
// #txtNumProcesso como sinal — o eproc reaproveita esse id tanto no
// formulário (<input>) quanto na tela de resultado (<dd> com o número do
// processo), então a contagem nunca fica em 0 de forma confiável (isso foi
// um bug real: um captcha errado foi aceito como certo por causa disso).
async function aguardarSaidaDoFormulario(
  page: Page,
  timeoutMs: number,
): Promise<boolean> {
  await page.waitForLoadState('load', { timeout: timeoutMs }).catch(() => {});

  const prazo = Date.now() + timeoutMs;
  while (Date.now() < prazo) {
    if ((await page.locator('#txtInfraCaptcha').count()) === 0) return true;
    await page.waitForTimeout(300);
  }
  return false;
}

export type ResolverCaptchaOpcoes = {
  preencherFormulario: (page: Page) => Promise<void>;
  signal: AbortSignal;
  tentativasMaximas?: number;
  timeoutSubmissaoMs?: number;
};

export type ResultadoCaptcha = { tentativas: number };

// Resolve o captcha do eproc de ponta a ponta, com nova tentativa
// automática em caso de falha: extrai a imagem, reconhece via PaddleOCR
// (serviço HTTP compartilhado com o PACEC Contábil — ver ocr.ts),
// preenche #txtInfraCaptcha e clica em "Consultar" (#sbmNovo). Se o
// captcha for rejeitado (ou o OCR não conseguir ler nada), recarrega a
// página — a imagem do captcha é gerada a cada carregamento, não há botão
// de "atualizar" separado — e tenta de novo.
//
// Lança JudicialCollectorError('EPROC_CAPTCHA_FAILED', ...) se esgotar as
// tentativas — não existe fallback manual aqui (diferente do script de
// validação original): o worker não tem tela, e o `attempts` de
// judicial.queries já cobre a repetição em nível de job.
export async function resolverCaptchaEproc(
  page: Page,
  opcoes: ResolverCaptchaOpcoes,
): Promise<ResultadoCaptcha> {
  const {
    preencherFormulario,
    signal,
    tentativasMaximas = 5,
    timeoutSubmissaoMs = 30_000,
  } = opcoes;

  for (let tentativa = 1; tentativa <= tentativasMaximas; tentativa++) {
    signal.throwIfAborted();

    if (tentativa > 1) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
      await preencherFormulario(page);
    }

    const campoCaptcha = page.locator('#txtInfraCaptcha');
    await campoCaptcha.waitFor({ state: 'visible', timeout: 30_000 });

    const imagemCaptcha = await pegarImagemCaptchaEproc(page);
    signal.throwIfAborted();

    const reconhecimento = await reconhecerImagemCaptchaEproc(imagemCaptcha);
    const { codigo, textoBruto } = reconhecimento;
    // Sempre visível no log — antes isso era calculado e descartado, sem
    // nenhum jeito de saber o que o OCR realmente leu quando errava.
    console.log(
      `[eproc-captcha] tentativa ${tentativa}/${tentativasMaximas}: OCR leu "${textoBruto}" -> código "${codigo}"`,
    );
    await salvarDebugCaptcha(tentativa, imagemCaptcha, reconhecimento);
    if (!codigo) continue; // OCR não extraiu nada; tenta de novo com captcha novo

    await campoCaptcha.fill(codigo);
    await page.locator('#sbmNovo').click();

    if (await aguardarSaidaDoFormulario(page, timeoutSubmissaoMs)) {
      return { tentativas: tentativa };
    }
  }

  throw new JudicialCollectorError(
    'EPROC_CAPTCHA_FAILED',
    `Captcha do eproc não resolvido após ${tentativasMaximas} tentativas.`,
  );
}
