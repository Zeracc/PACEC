// Verificação manual contra a API REAL do DJEN (comunicaapi.pje.jus.br).
// Não faz parte do `test:juridico`: depende de rede externa e de dados que
// mudam todo dia. Só lê a API pública; não grava nada em banco.
//
//   bun run --filter @pacec/djen-collector smoke -- <numeroOab> <uf>
import {
  descobrirIdentidades,
  descreverCandidato,
  DjenClient,
  DjenError,
} from './src/index.js';

const [numero, uf] = process.argv.slice(2);
if (!numero || !uf) {
  console.error('Uso: bun smoke.ts <numeroOab> <uf>');
  process.exit(2);
}

const cliente = new DjenClient({
  aoRepetir: (i) =>
    console.warn(`  [espera ${i.tentativa}] ${i.motivo} — ${i.esperaMs}ms`),
});
const hoje = new Date();
const diasAtras = (n: number) =>
  new Date(
    Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() - n),
  )
    .toISOString()
    .slice(0, 10);

let falhas = 0;
const confere = (nome: string, ok: boolean, detalhe = '') => {
  console.log(
    `  ${ok ? 'ok   ' : 'FALHA'} ${nome}${detalhe ? ` — ${detalhe}` : ''}`,
  );
  if (!ok) falhas++;
};

console.log(`\nDJEN real — OAB ${numero}/${uf}\n`);

const nacional = await cliente.consultar({
  oab: { numero, uf },
  periodo: { inicio: diasAtras(30), fim: diasAtras(0) },
});
const tribunais = [...new Set(nacional.comunicacoes.map((c) => c.tribunal))];
console.log(
  `1) nacional, 30 dias: ${nacional.comunicacoes.length} em ${tribunais.length} tribunais`,
);
confere(
  'sem id duplicado',
  new Set(nacional.comunicacoes.map((c) => c.id)).size ===
    nacional.comunicacoes.length,
);
confere(
  'toda comunicação atribuída à OAB',
  nacional.naoConfirmadas === 0,
  `${nacional.naoConfirmadas} não confirmadas`,
);

const primeiroTribunal = tribunais[0];
if (primeiroTribunal) {
  const restrito = await cliente.consultar({
    oab: { numero, uf },
    periodo: { inicio: diasAtras(30), fim: diasAtras(0) },
    escopo: { tribunais: [primeiroTribunal] },
  });
  const ids = new Set(nacional.comunicacoes.map((c) => c.id));
  console.log(`2) só ${primeiroTribunal}: ${restrito.comunicacoes.length}`);
  confere(
    'restrito ⊆ nacional',
    restrito.comunicacoes.every((c) => ids.has(c.id)),
  );
}

console.log('3) descoberta de identidades (1 ano)');
const candidatos = await descobrirIdentidades(cliente, {
  numero,
  uf,
  periodo: { inicio: diasAtras(365), fim: diasAtras(0) },
});
for (const c of candidatos) console.log(`   ${descreverCandidato(c)}`);
confere(
  'no máximo uma identidade exata',
  candidatos.filter((c) => c.confianca === 'exata').length <= 1,
);

try {
  await cliente.consultar({
    oab: { numero, uf: 'XX' },
    periodo: { inicio: diasAtras(1), fim: diasAtras(0) },
  });
  confere('UF inválida é recusada', false);
} catch (error) {
  confere(
    'UF inválida é recusada',
    error instanceof DjenError && error.code === 'DJEN_UF_OAB_INVALIDA',
  );
}

console.log(`\n${falhas === 0 ? 'OK' : `${falhas} falha(s)`}\n`);
process.exit(falhas === 0 ? 0 : 1);
