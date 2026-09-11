import type { JudicialCollector, JudicialSnapshot } from '@pacec/judicial';
import type { Page } from 'playwright';
import { chromium } from 'playwright-extra';
import Stealth from 'puppeteer-extra-plugin-stealth';

import { resolverCaptchaEproc } from './captcha.js';
import { JudicialCollectorError } from './errors.js';
import {
  aguardarCapaOuNaoEncontrado,
  baixarDocumentos,
  extrairEventos,
} from './extraction.js';

export { JudicialCollectorError } from './errors.js';

chromium.use(Stealth());

const URL_CONSULTA =
  'https://eproc-consulta-publica-1g.tjmg.jus.br/eproc/externo_controlador.php?acao=processo_consulta_publica';

const REGEX_PROCESSO_CNJ = /^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/;

export type EprocCollectorOpcoes = {
  headless?: boolean; // sempre true em produção; false só ajuda debug local
  tentativasCaptcha?: number;
};

// Coletor de consulta pública do eproc/TJMG (1º grau, comarcas que usam
// e-Proc em vez de PJe). Implementa o mesmo contrato JudicialCollector do
// TjmgCollector (PJe): entrada só com processNumber + signal, saída sempre
// completa (`complete: true`) ou lança erro — nunca devolve snapshot
// parcial.
//
// Diferenças de arquitetura em relação ao TjmgCollector que valem
// registrar:
//  - Tem captcha (imagem de 4 caracteres pretos sobre linhas coloridas
//    decorativas). Resolvido sozinho: extrai a imagem embutida no HTML,
//    escala e reconhece via PaddleOCR — o mesmo serviço HTTP
//    autohospedado que o PACEC Contábil já usa pro OCR de documentos
//    (packages/pacec-eproc-collector/src/ocr.ts; PADDLEOCR_API_URL /
//    PADDLEOCR_API_TOKEN em .env.juridico apontam pro mesmo container) —
//    preenche o campo, envia. Se for rejeitado, recarrega a página (novo
//    captcha) e tenta de novo, até `tentativasCaptcha` vezes (padrão 5) —
//    depois disso lança EPROC_CAPTCHA_FAILED e deixa o `attempts` do job
//    (nível acima) decidir se tenta de novo. (Duas abordagens anteriores
//    já foram abandonadas aqui: áudio do captcha + Whisper — a voz
//    sintética errava a maioria das vezes, fora da distribuição de treino
//    do modelo; e Tesseract local — validado ao vivo contra 12 captchas
//    reais, acertava só ~15-20% por tentativa isolada.)
//  - Usa playwright-extra + stealth (o TjmgCollector aparentemente não
//    precisa) — nunca cheguei a provar que é estritamente necessário pro
//    eproc, só que não atrapalha. Se quiserem reduzir dependência, dá pra
//    trocar por `chromium.launch()` puro do 'playwright' e testar se o
//    captcha continua resolvendo igual.
//  - O texto do botão de "carregar mais eventos" varia por processo
//    ("listar todos os eventos" vs "carregar mais páginas") — tratado com
//    um loop que aceita os dois, validado ao vivo contra ambos os casos.
export class EprocCollector implements JudicialCollector {
  private readonly headless: boolean;
  private readonly tentativasCaptcha: number;

  constructor(opcoes: EprocCollectorOpcoes = {}) {
    this.headless = opcoes.headless ?? true;
    this.tentativasCaptcha = opcoes.tentativasCaptcha ?? 5;
  }

  async collect(input: {
    processNumber: string;
    signal: AbortSignal;
  }): Promise<Omit<JudicialSnapshot, 'caseId' | 'organizationId'>> {
    const { processNumber, signal } = input;

    if (!REGEX_PROCESSO_CNJ.test(processNumber)) {
      throw new JudicialCollectorError(
        'EPROC_INVALID_PROCESS_NUMBER',
        `Número de processo fora do formato CNJ: ${processNumber}`,
      );
    }
    signal.throwIfAborted();

    const browser = await chromium.launch({ headless: this.headless });
    // Rede de segurança: se o worker abortar (perdeu a lease) no meio de
    // uma espera longa do Playwright que não olha pro signal, derruba o
    // browser pra destravar qualquer coisa pendente.
    const aoAbortar = () => void browser.close().catch(() => {});
    signal.addEventListener('abort', aoAbortar);

    try {
      const context = await browser.newContext();
      const page = await context.newPage();

      const preencherFormulario = async (p: Page) => {
        await p.locator('#txtNumProcesso').fill(processNumber);
      };

      await page.goto(URL_CONSULTA, {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
      await preencherFormulario(page);
      signal.throwIfAborted();

      await resolverCaptchaEproc(page, {
        preencherFormulario,
        signal,
        tentativasMaximas: this.tentativasCaptcha,
      });

      await aguardarCapaOuNaoEncontrado(page, signal);

      const { movements, documentosParaBaixar } = await extrairEventos(
        page,
        signal,
      );
      signal.throwIfAborted();

      const documents = await baixarDocumentos(
        page,
        signal,
        documentosParaBaixar,
        processNumber,
      );

      return {
        tribunal: 'TJMG_1G_EPROC',
        processNumber,
        collectedAt: new Date().toISOString(),
        complete: true,
        movements,
        documents,
      };
    } finally {
      signal.removeEventListener('abort', aoAbortar);
      await browser.close().catch(() => {});
    }
  }
}
