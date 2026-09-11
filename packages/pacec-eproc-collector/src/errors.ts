// A convenção real do monorepo (ver @pacec/judicial, packages/tjmg-collector
// e apps/juridico-worker/src/processor.ts) é `Error` simples cujo
// `.message` É o código estável — quem consome verifica com
// `error.message === 'CODIGO'`. Por isso `.message` aqui é sempre só o
// `code`; `detail` carrega o texto legível/contexto só pra log, nunca deve
// ser usado pra decidir comportamento.
export class JudicialCollectorError extends Error {
  readonly code: string;
  readonly detail?: string;

  constructor(code: string, detail?: string) {
    super(code);
    this.name = 'JudicialCollectorError';
    this.code = code;
    this.detail = detail;
  }
}
