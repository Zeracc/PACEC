import { DjenError } from './errors.js';
import { dormir, Limitador } from './limitador.js';

export type OpcoesHttp = {
  baseUrl: string;
  timeoutMs: number;
  tentativas: number;
  /** Espera base do backoff exponencial, em ms. */
  esperaBaseMs: number;
  /** Compartilhado por todas as requisições do cliente. */
  limitador: Limitador;
  /** Injetável pra teste; padrão é o fetch nativo do Node 18+. */
  fetchImpl: typeof fetch;
  /** Chamado a cada tentativa perdida — plugue o logger de vocês. */
  aoRepetir?: (info: {
    url: string;
    tentativa: number;
    motivo: string;
    esperaMs: number;
  }) => void;
};

/**
 * GET com auto-regulagem de taxa, retry e backoff.
 *
 * Dois cuidados registrados, os dois medidos contra a API real:
 *
 * 1. **429 é esperado, não excepcional.** O DJEN permite 20 requisições por
 *    janela (`X-RateLimit-Limit: 20`) e devolve 429 na 20ª sem pausa. Como ele
 *    informa `Retry-After` e `x-ratelimit-reset`, a espera vem da resposta, e
 *    o 429 tem orçamento de tentativas próprio — estourar a taxa não pode
 *    consumir o mesmo saldo de retry que uma falha de verdade.
 *
 * 2. **500 nem sempre é transitório.** A API responde 500 com
 *    `{"status":"error","message":"O sistema está muito ocupado. Tente
 *    novamente mais tarde."}` também para PARÂMETRO malformado — reproduzido
 *    mandando `siglaTribunal=TJMG,TJSP`. A mensagem sugere carga, mas o erro é
 *    determinístico e repetir não resolve. Por isso o `tentativas` de 5xx é
 *    baixo, e o cliente nunca monta esse tipo de parâmetro.
 */
export async function getJson<T>(
  caminho: string,
  params: Record<string, string | number | undefined>,
  opcoes: OpcoesHttp,
  signal?: AbortSignal,
): Promise<T> {
  const url = new URL(caminho, opcoes.baseUrl);
  for (const [chave, valor] of Object.entries(params)) {
    if (valor !== undefined && valor !== '')
      url.searchParams.set(chave, String(valor));
  }
  const alvo = url.toString();

  let ultimoMotivo = 'desconhecido';
  let tentativasFalha = 0;
  // Orçamento próprio para 429: bater no teto é normal num fan-out e não
  // deve gastar o retry reservado a falha real.
  let tentativas429 = 0;
  const MAX_429 = 8;

  while (tentativasFalha < opcoes.tentativas && tentativas429 <= MAX_429) {
    signal?.throwIfAborted();
    await opcoes.limitador.aguardarVez(signal);

    // Timeout por tentativa, combinado com o abort de quem chamou.
    const doTimeout = new AbortController();
    const t = setTimeout(
      () => doTimeout.abort(new Error('timeout')),
      opcoes.timeoutMs,
    );
    const combinado = combinarSignals(signal, doTimeout.signal);

    try {
      const resp = await opcoes.fetchImpl(alvo, {
        signal: combinado,
        headers: { accept: 'application/json' },
      });
      opcoes.limitador.registrarResposta(resp.headers);

      if (resp.ok) {
        const texto = await resp.text();
        try {
          return JSON.parse(texto) as T;
        } catch {
          throw new DjenError(
            'DJEN_RESPOSTA_INESPERADA',
            `Resposta do DJEN não é JSON válido (HTTP ${resp.status}).`,
            texto.slice(0, 500),
          );
        }
      }

      if (resp.status === 429) {
        tentativas429 += 1;
        const informada = opcoes.limitador.esperaApos429(resp.headers);
        const esperaMs =
          informada ?? opcoes.esperaBaseMs * 2 ** Math.min(tentativas429, 5);
        opcoes.aoRepetir?.({
          url: alvo,
          tentativa: tentativas429,
          motivo: 'HTTP 429 (taxa)',
          esperaMs,
        });
        await dormir(esperaMs, signal);
        continue; // não conta como falha
      }

      // 4xx que não seja 429: erro nosso, repetir não adianta.
      if (resp.status < 500) {
        throw new DjenError(
          'DJEN_RESPOSTA_INESPERADA',
          `DJEN recusou a consulta (HTTP ${resp.status}).`,
          (await resp.text()).slice(0, 500),
        );
      }
      ultimoMotivo = `HTTP ${resp.status}`;
    } catch (erro) {
      if (erro instanceof DjenError) throw erro;
      signal?.throwIfAborted();
      ultimoMotivo = erro instanceof Error ? erro.message : String(erro);
    } finally {
      clearTimeout(t);
    }

    tentativasFalha += 1;
    if (tentativasFalha < opcoes.tentativas) {
      const esperaMs =
        opcoes.esperaBaseMs * 2 ** (tentativasFalha - 1) +
        Math.floor(Math.random() * 250);
      opcoes.aoRepetir?.({
        url: alvo,
        tentativa: tentativasFalha,
        motivo: ultimoMotivo,
        esperaMs,
      });
      await dormir(esperaMs, signal);
    }
  }

  const porTaxa = tentativas429 > MAX_429;
  throw new DjenError(
    'DJEN_INDISPONIVEL',
    porTaxa
      ? `DJEN recusou por limite de taxa após ${tentativas429} esperas. Reduza \`concorrencia\` ou divida o trabalho.`
      : `DJEN indisponível após ${opcoes.tentativas} tentativas (último erro: ${ultimoMotivo}).`,
  );
}

function combinarSignals(
  a: AbortSignal | undefined,
  b: AbortSignal,
): AbortSignal {
  if (!a) return b;
  // AbortSignal.any é Node >= 20; o fallback cobre o 18.
  const any = (
    AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }
  ).any;
  if (typeof any === 'function') return any([a, b]);
  const ctrl = new AbortController();
  const repassar = (s: AbortSignal) => () => ctrl.abort(s.reason);
  a.addEventListener('abort', repassar(a), { once: true });
  b.addEventListener('abort', repassar(b), { once: true });
  return ctrl.signal;
}
