import {
  extrairTextoDocumentoViaOcr,
  JUDICIAL_PROCESS_NOT_FOUND,
  type JudicialCollector,
  type JudicialMovement,
  tipoSuportadoPeloOcr,
} from '@pacec/judicial';
import { chromium, type Locator } from 'playwright';

const base = 'https://pje-consulta-publica.tjmg.jus.br/';
async function waitForChange(
  table: Locator,
  previous: string,
  signal: AbortSignal,
) {
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    signal.throwIfAborted();
    const text = await table.innerText();
    if (text.trim() && text !== previous) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('TABLE_UPDATE_TIMEOUT');
}
export class TjmgCollector implements JudicialCollector {
  async collect({
    processNumber,
    signal,
  }: Parameters<JudicialCollector['collect']>[0]) {
    if (!/^\d{7}-\d{2}\.\d{4}\.8\.13\.\d{4}$/.test(processNumber))
      throw new Error('INVALID_TJMG_NUMBER');
    signal.throwIfAborted();
    const browser = await chromium.launch({
      headless: process.env.JURIDICO_HEADLESS !== 'false',
    });
    const close = () => {
      void browser.close().catch(() => undefined);
    };
    signal.addEventListener('abort', close, { once: true });
    try {
      signal.throwIfAborted();
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page
        .locator(
          '[id="fPP:numProcesso-inputNumeroProcessoDecoration:numProcesso-inputNumeroProcesso"]',
        )
        .fill(processNumber);
      await page.locator('[id="fPP:searchProcessos"]').click();
      const row = page
        .locator('tr')
        .filter({ hasText: processNumber })
        .filter({ has: page.locator('a[title="Ver Detalhes"]') });
      // A busca já respondeu quando chegamos aqui — se a linha do processo
      // não aparecer em poucos segundos, não é uma página lenta, é porque o
      // PJe não tem esse processo. Timeout curto e dedicado (bem menor que
      // o 30s padrão de ação), tratado como resultado de negócio
      // (JUDICIAL_PROCESS_NOT_FOUND), nunca como falha técnica — só assim o
      // AutoJudicialCollector pode decidir tentar o eproc em vez de
      // propagar erro.
      const found = await row
        .locator('a[title="Ver Detalhes"]')
        .waitFor({ state: 'visible', timeout: 8_000 })
        .then(() => true)
        .catch(() => false);
      if (!found) {
        // Distingue de falha real checando o próprio formulário de busca
        // (não a mesma condição "Ver Detalhes" que já sabemos ausente numa
        // busca por número exato — que sempre daria zero mesmo no caso
        // legítimo de "não encontrado", e derrubaria esse branch sempre).
        // Se o botão de busca sumiu, a página real quebrou/navegou pra
        // outro lugar; se continua lá, a busca só respondeu vazio mesmo.
        const searchFormIntact = await page
          .locator('[id="fPP:searchProcessos"]')
          .count();
        if (!searchFormIntact) throw new Error('PJE_UNEXPECTED_PAGE');
        throw new Error(JUDICIAL_PROCESS_NOT_FOUND);
      }
      const popup = page.waitForEvent('popup');
      await row.locator('a[title="Ver Detalhes"]').click();
      const details = await popup;
      await details.waitForLoadState('domcontentloaded');
      const panel = details.locator('[id$=":processoEventoPanel_body"]');
      const table = panel.locator('table[id$=":processoEvento"]');
      await table.waitFor();
      const total = Number(
        (
          await panel
            .locator('span')
            .filter({ hasText: /^\s*\d+ resultados encontrados\s*$/ })
            .innerText()
        ).match(/\d+/)?.[0],
      );
      const slider = panel.locator('.rich-inslider-right-num');
      const pages = (await slider.count())
        ? Number(await slider.innerText())
        : 1;
      if (
        !Number.isInteger(total) ||
        !Number.isInteger(pages) ||
        pages < 1 ||
        pages > 500
      )
        throw new Error('INVALID_PAGINATION');
      const movements: JudicialMovement[] = [];
      const seen = new Set<string>();
      for (let current = 1; current <= pages; current++) {
        signal.throwIfAborted();
        const items = await table.evaluate((element) =>
          [...(element as HTMLTableElement).rows]
            .filter((row) => row.closest('table') === element)
            .map((row) => {
              const text = row.cells[0]?.innerText.trim() ?? '';
              const match = text.match(
                /^(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2})\s*-\s*([\s\S]*)$/,
              );
              return match
                ? {
                    occurredAt: match[1],
                    description: match[2],
                    documentReference: row.cells[1]?.innerText.trim() || null,
                  }
                : null;
            })
            .filter((item) => item !== null),
        );
        const key = JSON.stringify(items);
        if (seen.has(key)) throw new Error('REPEATED_PAGE');
        seen.add(key);
        movements.push(...items);
        if (current < pages) {
          const previous = await table.innerText();
          await panel
            .locator('.rich-inslider-inc-horizontal[id$="ArrowInc"]')
            .click();
          await waitForChange(table, previous, signal);
        }
      }
      if (movements.length !== total) throw new Error('INCOMPLETE_MOVEMENTS');
      const docs = details.locator('table[id$=":processoDocumentoGridTab"]');
      await docs.waitFor();
      const expected = await docs.evaluate((table) => {
        let parent = table.parentElement;
        while (parent) {
          const counts = [
            ...parent.innerText.matchAll(/(\d+) resultados encontrados/g),
          ];
          if (counts.length === 1) return Number(counts[0][1]);
          if (counts.length > 1) break;
          parent = parent.parentElement;
        }
        return null;
      });
      const links = await docs
        .locator('a[title="Visualizar"][onclick*="documentoSemLoginHTML"]')
        .evaluateAll((anchors) =>
          anchors.map((a) => ({
            title: (a as HTMLElement).innerText.trim(),
            url: a
              .getAttribute('onclick')
              ?.match(/openPopUp\(\s*'[^']*'\s*,\s*'([^']+)'/)?.[1],
          })),
        );
      if (expected === null || links.length !== expected)
        throw new Error('INCOMPLETE_DOCUMENTS');
      const documents = [];
      for (const link of links) {
        signal.throwIfAborted();
        if (!link.url) throw new Error('MISSING_DOCUMENT_URL');
        const url = new URL(link.url, base);
        if (
          url.origin !== new URL(base).origin ||
          !url.pathname.endsWith('/documentoSemLoginHTML.seam')
        )
          throw new Error('INVALID_DOCUMENT_URL');
        const id = url.searchParams.get('idProcessoDoc');
        if (!id || !/^\d+$/.test(id)) throw new Error('INVALID_DOCUMENT_ID');

        // O nome do endpoint ("documentoSemLoginHTML") sugere que o PJe
        // sempre serve isso como HTML de texto, mas não é uma garantia
        // documentada — checa o content-type de verdade em vez de confiar
        // no nome da URL. Requisição via `context.request` reaproveita os
        // cookies da sessão sem gastar tempo abrindo/renderizando uma aba à
        // toa quando o resultado for um PDF (jogado fora de qualquer jeito
        // no caminho HTML).
        const respostaBruta = await context.request.get(url.href, {
          timeout: 60_000,
        });
        if (!respostaBruta.ok()) throw new Error('DOCUMENT_HTTP_FAILURE');
        const contentType = (respostaBruta.headers()['content-type'] ?? '')
          .split(';')[0]!
          .trim()
          .toLowerCase();

        let text: string;
        if (contentType === 'text/html') {
          const doc = await context.newPage();
          try {
            await doc.goto(url.href, {
              waitUntil: 'domcontentloaded',
              timeout: 60_000,
            });
            text = await doc.locator('body').innerText();
          } finally {
            await doc.close();
          }
        } else if (tipoSuportadoPeloOcr(contentType)) {
          // Documento não veio como HTML de texto (PDF escaneado, imagem)
          // — cai pro PaddleOCR (mesmo serviço compartilhado do captcha do
          // eproc) em vez de falhar direto. Ainda não testado ao vivo
          // contra um documento real assim.
          const bytes = await respostaBruta.body();
          try {
            const reconhecido = await extrairTextoDocumentoViaOcr(
              bytes,
              contentType,
              `${processNumber}-${id}`,
            );
            text = reconhecido.text;
          } catch (error) {
            throw new Error(
              `DOCUMENT_OCR_FAILED: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        } else {
          throw new Error('UNSUPPORTED_DOCUMENT_CONTENT_TYPE');
        }

        if (!text.includes(processNumber) || text.trim().length < 100)
          throw new Error('INVALID_DOCUMENT_CONTENT');
        documents.push({ id, title: link.title, text });
      }
      return {
        tribunal: 'TJMG_1G' as const,
        processNumber,
        collectedAt: new Date().toISOString(),
        complete: true,
        movements,
        documents,
      };
    } finally {
      signal.removeEventListener('abort', close);
      await browser.close();
    }
  }
}
