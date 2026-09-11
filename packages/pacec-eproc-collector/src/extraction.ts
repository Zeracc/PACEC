import {
  extrairTextoDocumentoViaOcr,
  JUDICIAL_PROCESS_NOT_FOUND,
  tipoSuportadoPeloOcr,
} from '@pacec/judicial';
import type { Page } from 'playwright';

import { JudicialCollectorError } from './errors.js';

// Depois do captcha resolvido, a tela pode ir pra "Capa do Processo"
// (achou) ou mostrar uma mensagem de não localizado (não achou) — nunca
// testado ao vivo contra um número que genuinamente não existe no eproc,
// então o texto exato da mensagem de "não encontrado" é uma suposição
// (variações comuns em sistemas PJe-Infra/eproc). Valide contra um caso
// real antes de confiar cegamente no fallback automático pro PJe→eproc; se
// o texto real for outro, ajuste o regex abaixo. Poll manual (não
// Promise.race de dois waitFor) porque um dos dois pode nunca aparecer sem
// nunca "timeoutar" antes do outro — queremos o primeiro que aparecer, não
// o primeiro que resolve OU rejeita.
const NAO_ENCONTRADO =
  /processo n(ã|a)o (encontrado|localizado)|nenhum registro encontrado/i;

export async function aguardarCapaOuNaoEncontrado(
  page: Page,
  signal: AbortSignal,
  timeoutMs = 30_000,
): Promise<void> {
  const prazo = Date.now() + timeoutMs;
  while (Date.now() < prazo) {
    signal.throwIfAborted();
    if (await page.getByText('Capa do Processo', { exact: true }).count())
      return;
    if (await page.getByText(NAO_ENCONTRADO).count()) {
      throw new JudicialCollectorError(
        JUDICIAL_PROCESS_NOT_FOUND,
        'Eproc respondeu que o processo não foi localizado.',
      );
    }
    await page.waitForTimeout(300);
  }
  throw new JudicialCollectorError(
    'EPROC_UNEXPECTED_PAGE',
    'Tela de detalhes do processo não carregou como esperado (nem confirmação, nem "não encontrado").',
  );
}

// IMPORTANTE: o JudicialSnapshot de vocês só tem `movements`/`documents`
// (não tem campo pra capa do processo, partes, assuntos etc.) —
// presumidamente porque isso já mora em judicial.cases. A versão original
// deste extrator (POC standalone) também coletava capa/partes/assuntos/
// informações adicionais; cortei tudo isso aqui pra bater exatamente com o
// contrato. Se quiserem aproveitar esses dados depois, dá pra reintroduzir
// numa função separada (ex. extrairMetadadosProcesso) chamada por fora do
// collect(), sem mexer no shape do snapshot.

// Por padrão a tela mostra só parte dos eventos, com um link pra carregar o
// resto — o texto varia conforme o processo: "Clique aqui para listar
// todos os eventos" (um link só) num caso, "Clique aqui para carregar mais
// páginas" (paginação de verdade, pode repetir) em outro — validado ao
// vivo contra os dois casos. Por isso o loop: clica enquanto o link
// existir, até não sobrar mais página ou bater o limite de segurança (aí
// lança erro em vez de devolver uma lista incompleta silenciosamente).
const SELETOR_CARREGAR_MAIS =
  /clique aqui para (carregar mais p[aá]ginas|listar todos os eventos)/i;

async function carregarTodosOsEventos(
  page: Page,
  signal: AbortSignal,
  { maxCliques = 50, timeoutPorClique = 30_000 } = {},
): Promise<void> {
  const link = page.locator('a', { hasText: SELETOR_CARREGAR_MAIS });

  let cliques = 0;
  while (cliques < maxCliques && (await link.count())) {
    signal.throwIfAborted();

    const linhasAntes = await page.locator('table tr').count();
    const urlAntes = page.url();

    await link.first().click();

    // Cobre tanto navegação de página inteira quanto atualização via AJAX:
    // espera a URL mudar OU o total de linhas da página aumentar.
    await Promise.race([
      page
        .waitForURL((url) => url.href !== urlAntes, {
          timeout: timeoutPorClique,
        })
        .catch(() => {}),
      page
        .waitForFunction(
          (n) => document.querySelectorAll('table tr').length > n,
          linhasAntes,
          {
            timeout: timeoutPorClique,
          },
        )
        .catch(() => {}),
    ]);

    cliques++;
  }

  if (cliques >= maxCliques) {
    throw new JudicialCollectorError(
      'INCOMPLETE_MOVEMENTS',
      `Limite de ${maxCliques} cliques em "carregar mais" atingido; lista de eventos pode estar incompleta.`,
    );
  }
}

type DocumentoLink = {
  nome: string;
  url: string;
  mimetype: string | null;
  docId: string | null;
};
type EventoBruto = {
  evento: string;
  dataHora: string;
  descricao: string;
  usuario: string;
  documento: DocumentoLink | null;
};

// Nenhuma função nomeada (const/function) dentro do callback abaixo: o
// tsx/esbuild que roda este worker injeta um helper `__name(...)` pra
// preservar o `.name` de qualquer função atribuída a um binding nomeado —
// mas esse helper só existe no escopo Node, não dentro do sandbox isolado
// do navegador que o Playwright usa pra rodar este callback serializado.
// QUALQUER `const nome = (...) => ...` em QUALQUER profundidade dentro do
// evaluate() vira `ReferenceError: __name is not defined` em runtime
// (validado ao vivo duas vezes — mover pra um escopo mais interno não
// resolve, só muda a linha do stack trace). Funções anônimas passadas
// direto como argumento (sem nome pra inferir/preservar) não sofrem isso —
// por isso toda limpeza de texto abaixo é inline, repetida, nunca extraída
// pra um `const` compartilhado.
async function extrairEventosBrutos(page: Page): Promise<EventoBruto[]> {
  return page.evaluate(() => {
    const tabelaEventos = [...document.querySelectorAll('table')].find(
      (tabela) => {
        const linhaCabecalho = tabela.rows[0];
        if (!linhaCabecalho) return false;
        const celulas = [...linhaCabecalho.cells].map((el) =>
          (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
        );
        return [
          'Evento',
          'Data/Hora',
          'Descrição',
          'Usuário',
          'Documentos',
        ].every((h, i) => celulas[i] === h);
      },
    );
    if (!tabelaEventos) return [];

    return [...tabelaEventos.rows].slice(1).map((linha) => {
      const celulas = [...linha.cells];
      const link = celulas[4]?.querySelector('a.infraLinkDocumento');
      return {
        evento: (celulas[0]?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        dataHora: (celulas[1]?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        descricao: (celulas[2]?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        usuario: (celulas[3]?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        documento: link
          ? {
              nome: (link.textContent ?? '').replace(/\s+/g, ' ').trim(),
              url: link.getAttribute('href') ?? '',
              mimetype: link.getAttribute('data-mimetype'),
              docId: link.getAttribute('data-doc'),
            }
          : null,
      };
    });
  });
}

// "dd/mm/yyyy hh:mm:ss" (horário de Brasília, sem DST desde 2019) -> ISO.
// Assumindo -03:00 fixo; ajuste se o TjmgCollector fizer diferente.
function paraIso(dataHoraBr: string): string {
  const m = dataHoraBr.match(
    /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/,
  );
  if (!m)
    throw new JudicialCollectorError(
      'INCOMPLETE_MOVEMENTS',
      `Data/hora em formato inesperado: "${dataHoraBr}"`,
    );
  const [, dd, mm, yyyy, hh, min, ss] = m;
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}-03:00`;
}

export type JudicialMovement = {
  occurredAt: string;
  description: string;
  documentReference: string | null;
};
export type JudicialDocument = { id: string; title: string; text: string };

// Passo único: carrega a lista completa de eventos, extrai o DOM uma vez
// só, e devolve tanto os `movements` quanto os documentos referenciados
// (com URL/docId, prontos pra baixarDocumentos) — evita reler a tabela
// duas vezes ou perder a referência aos links depois de mapear pra
// JudicialMovement.
export async function extrairEventos(
  page: Page,
  signal: AbortSignal,
): Promise<{
  movements: JudicialMovement[];
  documentosParaBaixar: DocumentoLink[];
}> {
  await carregarTodosOsEventos(page, signal);

  const eventos = await extrairEventosBrutos(page);
  if (eventos.length === 0) {
    throw new JudicialCollectorError(
      'INCOMPLETE_MOVEMENTS',
      'Nenhum evento encontrado na tela de detalhes.',
    );
  }

  const movements = eventos.map((evento) => ({
    occurredAt: paraIso(evento.dataHora),
    description: `[Evento ${evento.evento}] ${evento.descricao}`,
    documentReference: evento.documento?.nome ?? null,
  }));

  const documentosParaBaixar = eventos
    .map((evento) => evento.documento)
    .filter((doc): doc is DocumentoLink => doc !== null);

  return { movements, documentosParaBaixar };
}

// Baixa cada documento referenciado nos eventos (deduplicando por
// docId/URL — o mesmo documento pode ser citado em mais de um evento).
// Diferente da versão POC original: aqui QUALQUER falha aborta a coleta
// inteira (lança em vez de marcar um documento como "erro" e seguir) —
// invariante do JudicialCollector: nunca devolver snapshot parcial.
export async function baixarDocumentos(
  page: Page,
  signal: AbortSignal,
  documentosParaBaixar: DocumentoLink[],
  processNumber: string,
): Promise<JudicialDocument[]> {
  const vistos = new Map<string, JudicialDocument>();

  for (const doc of documentosParaBaixar) {
    signal.throwIfAborted();

    const id = doc.docId ?? doc.url;
    if (!id) {
      throw new JudicialCollectorError(
        'INCOMPLETE_DOCUMENTS',
        `Documento "${doc.nome}" sem id nem URL.`,
      );
    }
    if (vistos.has(id)) continue;

    const url = new URL(doc.url, page.url());

    // Pede primeiro por fora do navegador (sem abrir aba) só pra inspecionar
    // o content-type — a maioria dos documentos do eproc vem como página
    // HTML de texto selecionável (innerText resolve com mais fidelidade do
    // que OCR), mas processos mais antigos ou anexos digitalizados às vezes
    // só existem como PDF/imagem de verdade. Requisição via
    // `context().request` reaproveita os mesmos cookies da sessão do
    // browser, sem gastar tempo renderizando uma aba à toa quando o
    // resultado vai ser jogado fora de qualquer jeito (caso do PDF).
    const respostaBruta = await page
      .context()
      .request.get(url.href, { timeout: 60_000 });
    if (!respostaBruta.ok()) {
      throw new JudicialCollectorError(
        'INCOMPLETE_DOCUMENTS',
        `Falha HTTP ao baixar documento "${doc.nome}": ${respostaBruta.status()}`,
      );
    }
    const contentType = (respostaBruta.headers()['content-type'] ?? '')
      .split(';')[0]!
      .trim()
      .toLowerCase();

    let texto: string;
    if (contentType === 'text/html') {
      // Abre uma aba de verdade só nesse caso: innerText já lida com
      // whitespace/estilo do jeito que o eproc realmente apresenta o
      // documento — reimplementar isso a partir do HTML bruto seria
      // reinventar o que o próprio navegador já faz melhor.
      const aba = await page.context().newPage();
      try {
        await aba.goto(url.href, {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        });
        texto = await aba.locator('body').innerText();
      } finally {
        await aba.close();
      }
    } else if (tipoSuportadoPeloOcr(contentType)) {
      // Documento não veio como HTML de texto — cai pro PaddleOCR (mesmo
      // serviço compartilhado do captcha) em vez de falhar direto. Ainda
      // não testado ao vivo contra um documento real assim; se acontecer
      // com frequência, vale revisitar a validação de conteúdo abaixo (o
      // OCR pode não reproduzir o número do processo caractere por
      // caractere igual ao original).
      const bytes = await respostaBruta.body();
      try {
        const reconhecido = await extrairTextoDocumentoViaOcr(
          bytes,
          contentType,
          `${processNumber}-${id}`,
        );
        texto = reconhecido.text;
      } catch (error) {
        throw new JudicialCollectorError(
          'INCOMPLETE_DOCUMENTS',
          `OCR falhou pro documento "${doc.nome}" (${contentType}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } else {
      throw new JudicialCollectorError(
        'INCOMPLETE_DOCUMENTS',
        `Documento "${doc.nome}" veio num formato não suportado (${contentType || 'desconhecido'}).`,
      );
    }

    if (texto.trim().length < 20) {
      throw new JudicialCollectorError(
        'INCOMPLETE_DOCUMENTS',
        `Documento "${doc.nome}" veio vazio ou incompleto.`,
      );
    }
    if (!texto.includes(processNumber)) {
      throw new JudicialCollectorError(
        'INCOMPLETE_DOCUMENTS',
        `Documento "${doc.nome}" não cita o número do processo — pode ter vindo errado.`,
      );
    }

    vistos.set(id, { id, title: doc.nome, text: texto });
  }

  return [...vistos.values()];
}
