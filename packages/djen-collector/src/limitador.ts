/**
 * Auto-regulagem de taxa guiada pelos headers da própria API.
 *
 * O DJEN declara o orçamento em toda resposta:
 *   X-RateLimit-Limit: 20
 *   X-RateLimit-Remaining: 19
 * e, ao estourar, responde 429 com `Retry-After` e `x-ratelimit-reset`
 * (epoch em segundos). Medido em 16/09/2026: a 20ª requisição sem pausa já
 * volta 429.
 *
 * Por isso este limitador não chuta intervalo fixo — ele lê o que a API
 * informa e só segura quando o saldo está no fim. É compartilhado por todas
 * as requisições de um `DjenClient`, então o fan-out por tribunal e o produto
 * identidade × recorte não conseguem furar o orçamento por acidente.
 */
export class Limitador {
  /** Saldo informado pela última resposta. */
  private restante = Number.POSITIVE_INFINITY;
  /** Quando a janela reabre (epoch ms), se a API informou. */
  private resetEm = 0;
  /** Serializa a checagem para dois pedidos não passarem pelo mesmo saldo. */
  private portao: Promise<void> = Promise.resolve();

  constructor(
    /** Saldo a partir do qual a gente segura e espera a janela reabrir. */
    private readonly margem = 2,
  ) {}

  /** Chamado antes de cada requisição; resolve quando é seguro disparar. */
  async aguardarVez(signal?: AbortSignal): Promise<void> {
    const minhaVez = this.portao.then(async () => {
      signal?.throwIfAborted();
      if (this.restante > this.margem) {
        // Consome otimisticamente: a resposta corrige com o valor real.
        this.restante -= 1;
        return;
      }
      const esperaMs = Math.max(0, this.resetEm - Date.now()) + 150;
      if (esperaMs > 0) await dormir(esperaMs, signal);
      // Janela nova: o saldo real vem na próxima resposta.
      this.restante = Number.POSITIVE_INFINITY;
      this.resetEm = 0;
    });
    // O portão nunca rejeita, senão um abort trava o cliente inteiro.
    this.portao = minhaVez.catch(() => {});
    return minhaVez;
  }

  /** Alimenta o limitador com o que a resposta informou. */
  registrarResposta(headers: Headers): void {
    const restante = inteiro(headers.get('x-ratelimit-remaining'));
    if (restante != null) this.restante = restante;

    const reset = inteiro(headers.get('x-ratelimit-reset'));
    // `x-ratelimit-reset` vem em epoch de segundos; alguns proxies mandam
    // segundos relativos. Aceitamos as duas leituras.
    if (reset != null)
      this.resetEm =
        reset > 1_000_000_000 ? reset * 1000 : Date.now() + reset * 1000;
  }

  /**
   * Quanto esperar depois de um 429, segundo a própria resposta.
   * Cai para o backoff de quem chamou quando a API não informa.
   */
  esperaApos429(headers: Headers): number | null {
    this.restante = 0;
    const retryAfter = inteiro(headers.get('retry-after'));
    if (retryAfter != null) {
      const ms = retryAfter * 1000 + 250;
      this.resetEm = Date.now() + ms;
      return ms;
    }
    const reset = inteiro(headers.get('x-ratelimit-reset'));
    if (reset != null) {
      const alvo =
        reset > 1_000_000_000 ? reset * 1000 : Date.now() + reset * 1000;
      this.resetEm = alvo;
      return Math.max(0, alvo - Date.now()) + 250;
    }
    return null;
  }
}

function inteiro(valor: string | null): number | null {
  if (valor == null) return null;
  const n = Number.parseInt(valor.trim(), 10);
  return Number.isFinite(n) ? n : null;
}

export function dormir(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
