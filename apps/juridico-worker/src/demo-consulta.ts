// Ferramenta manual pra gravar demo / testar rápido: roda a MESMA lógica
// de despacho PJe->eproc do worker real (AutoJudicialCollector) — mas sem
// fila, sem banco, sem API, sem precisar da stack inteira de pé. Só abre o
// navegador, consulta, e imprime o resultado no terminal. Nunca é
// importado pelo worker de produção (main.ts) — é um script solto.
//
// Uso (de dentro de apps/juridico-worker):
//   node --env-file=../../.env.juridico --import tsx src/demo-consulta.ts <numero-do-processo>
//
// Exemplo:
//   node --env-file=../../.env.juridico --import tsx src/demo-consulta.ts <NUMERO_CNJ_AUTORIZADO_PARA_TESTE>
//
// Respeita JURIDICO_HEADLESS do .env.juridico (mesma variável do worker
// real) — deixe JURIDICO_HEADLESS=false pra ver a janela abrindo, é o
// jeito mais fácil de gravar sem precisar montar caso/contato/grant no
// banco toda vez.
//
// Ctrl+C aborta a consulta em andamento (mesmo AbortSignal que o worker
// real usa pra derrubar o browser quando perde a lease).

import { EprocCollector } from '@pacec/eproc-collector';
import { TjmgCollector } from '@pacec/tjmg-collector';

import { AutoJudicialCollector } from './auto-collector.js';

const processNumber = process.argv[2];
if (!processNumber) {
  console.error(
    'Uso: node --env-file=../../.env.juridico --import tsx src/demo-consulta.ts <numero-do-processo>',
  );
  console.error('Exemplo: <NUMERO_CNJ_AUTORIZADO_PARA_TESTE>');
  process.exit(1);
}

const headless = process.env.JURIDICO_HEADLESS === 'false' ? false : true;
const pje = new TjmgCollector();
const eproc = new EprocCollector({ headless });
const auto = new AutoJudicialCollector(pje, eproc, {
  onFallbackToEproc: () => {
    console.log(
      '→ Não encontrado no PJe. Caindo pro eproc (captcha resolvido via PaddleOCR)...',
    );
  },
});

const controller = new AbortController();
process.once('SIGINT', () => {
  console.log('\nAbortando...');
  controller.abort();
});

console.log(`Consultando ${processNumber}`);
console.log('Tentando PJe primeiro...');
console.log(
  headless
    ? '(headless=true — nenhuma janela vai aparecer; defina JURIDICO_HEADLESS=false pra ver)'
    : '',
);

const inicio = Date.now();
try {
  const resultado = await auto.collect({
    processNumber,
    signal: controller.signal,
  });
  const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
  console.log('');
  console.log(`✔ Encontrado em: ${resultado.tribunal}`);
  console.log(`  Movimentações: ${resultado.movements.length}`);
  console.log(`  Documentos: ${resultado.documents.length}`);
  console.log(`  Tempo total: ${segundos}s`);
} catch (error) {
  const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
  console.log('');
  console.error(`✘ Falhou depois de ${segundos}s`);
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
