import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { describe, expect, test } from 'bun:test';

// O Jurídico vai virar um repositório próprio. Este teste calcula tudo o que
// os apps do Jurídico alcançam — por package.json, por import e por caminho
// relativo (tsconfig, eslint, testes) — e exige que caiba no manifesto. Uma
// dependência nova do Contábil quebra o teste; uma pendência resolvida também,
// até ser tirada da lista.
const raiz = resolve(import.meta.dirname, '../..');

type Manifesto = {
  apps: string[];
  pacotesDoJuridico: string[];
  compartilhadosSemBanco: string[];
  infraCompartilhada: Record<string, string>;
  pendentes: Record<string, string>;
};

const manifesto = JSON.parse(
  readFileSync(join(import.meta.dirname, 'manifesto.json'), 'utf8'),
) as Manifesto;

const ignorados = new Set([
  'node_modules',
  'dist',
  '.next',
  '.turbo',
  'generated',
]);
const extensoes = /\.(ts|tsx|js|mjs|cjs|json)$/;

/** Diretórios do workspace (`apps/*`, `packages/*`) e o nome de cada pacote. */
function workspace() {
  const porNome = new Map<string, string>();
  const dirs: string[] = [];
  for (const grupo of ['apps', 'packages']) {
    for (const nome of readdirSync(join(raiz, grupo))) {
      const dir = `${grupo}/${nome}`;
      if (!statSync(join(raiz, dir)).isDirectory()) continue;
      dirs.push(dir);
      const pacote = join(raiz, dir, 'package.json');
      if (existsSync(pacote))
        porNome.set(JSON.parse(readFileSync(pacote, 'utf8')).name, dir);
    }
  }
  return { porNome, dirs };
}

function arquivos(dir: string): string[] {
  const saida: string[] = [];
  for (const entrada of readdirSync(join(raiz, dir), { withFileTypes: true })) {
    if (ignorados.has(entrada.name)) continue;
    const caminho = `${dir}/${entrada.name}`;
    if (entrada.isDirectory()) saida.push(...arquivos(caminho));
    else if (extensoes.test(entrada.name)) saida.push(caminho);
  }
  return saida;
}

const { porNome, dirs } = workspace();

/** Diretório do workspace que contém um caminho absoluto, se houver. */
function dirDoWorkspace(absoluto: string) {
  const rel = relative(raiz, absoluto).split(sep).join('/');
  return dirs.find((dir) => rel === dir || rel.startsWith(`${dir}/`));
}

/** O que um diretório do workspace alcança diretamente, e por onde. */
function vizinhos(dir: string) {
  const achados = new Map<string, string>();
  const anotar = (alvo: string | undefined, origem: string) => {
    if (alvo && alvo !== dir && !achados.has(alvo)) achados.set(alvo, origem);
  };

  const pacote = join(raiz, dir, 'package.json');
  if (existsSync(pacote)) {
    const json = JSON.parse(readFileSync(pacote, 'utf8'));
    for (const campo of ['dependencies', 'devDependencies', 'peerDependencies'])
      for (const nome of Object.keys(json[campo] ?? {}))
        anotar(porNome.get(nome), `${dir}/package.json`);
  }

  for (const arquivo of arquivos(dir)) {
    const texto = readFileSync(join(raiz, arquivo), 'utf8');
    // Imports reais — comentários que citam um pacote não contam.
    for (const [, nome] of texto.matchAll(
      /(?:from\s+|import\s+|import\s*\(\s*|require\s*\(\s*)['"](@pacec\/[a-z0-9-]+)/g,
    ))
      anotar(porNome.get(nome), arquivo);
    anotarCaminhos(texto, arquivo, anotar);
  }
  return achados;
}

/**
 * Caminhos relativos que saem do diretório: tsconfig "extends", testes que
 * leem o package.json de outro app, e afins.
 */
function anotarCaminhos(
  texto: string,
  arquivo: string,
  anotar: (alvo: string | undefined, origem: string) => void,
) {
  for (const [, literal] of texto.matchAll(/['"`](\.{1,2}\/[^'"`\n]+)['"`]/g))
    anotar(dirDoWorkspace(resolve(raiz, dirname(arquivo), literal)), arquivo);
}

/**
 * Configuração da raiz que os apps do Jurídico herdam (o lint de cada app usa
 * o eslint.config da raiz). O package.json da raiz fica de fora: os scripts
 * citam os dois produtos e ele é reescrito na separação.
 */
const configDaRaiz = ['eslint.config.mjs', 'tsconfig.json'];

/** Tudo o que os apps do Jurídico alcançam, com o caminho da primeira chegada. */
function fechamento(inicio: string[], comRaiz = false) {
  const alcancados = new Map<string, string>(
    inicio.map((dir) => [dir, 'app do Jurídico']),
  );
  const fila = [...inicio];
  if (comRaiz)
    for (const arquivo of configDaRaiz)
      anotarCaminhos(
        readFileSync(join(raiz, arquivo), 'utf8'),
        arquivo,
        (alvo, origem) => {
          if (!alvo || alcancados.has(alvo)) return;
          alcancados.set(alvo, origem);
          fila.push(alvo);
        },
      );
  while (fila.length) {
    const atual = fila.shift()!;
    for (const [alvo, origem] of vizinhos(atual)) {
      if (alcancados.has(alvo)) continue;
      alcancados.set(alvo, origem);
      fila.push(alvo);
    }
  }
  return alcancados;
}

const permitidos = new Set([
  ...manifesto.apps,
  ...manifesto.pacotesDoJuridico,
  ...manifesto.compartilhadosSemBanco,
  ...Object.keys(manifesto.infraCompartilhada),
]);
const pendentes = Object.keys(manifesto.pendentes);

describe('separação do Jurídico', () => {
  test('o manifesto só cita diretórios que existem', () => {
    const citados = [...permitidos, ...pendentes];
    expect(citados.filter((dir) => !dirs.includes(dir))).toEqual([]);
    expect(new Set(citados).size).toBe(citados.length);
  });

  test('tudo o que o Jurídico alcança está no manifesto', () => {
    const alcancados = fechamento(manifesto.apps, true);
    // Algo do Contábil que o Jurídico passou a alcançar, e por onde.
    const inesperados = [...alcancados]
      .filter(([dir]) => !permitidos.has(dir) && !pendentes.includes(dir))
      .map(([dir, origem]) => `${dir} (via ${origem})`)
      .sort();
    // Pendência que deixou de ser alcançada: tire-a do manifesto.
    const resolvidos = pendentes.filter((dir) => !alcancados.has(dir));
    expect({ inesperados, resolvidos }).toEqual({
      inesperados: [],
      resolvidos: [],
    });
  });

  test('nenhum pacote do manifesto está sobrando', () => {
    const alcancados = fechamento(manifesto.apps, true);
    const sobrando = [
      ...manifesto.pacotesDoJuridico,
      ...manifesto.compartilhadosSemBanco,
    ].filter((dir) => !alcancados.has(dir));
    expect(sobrando).toEqual([]);
  });

  // Um compartilhado que alcança o banco carrega o schema do Contábil junto.
  test('compartilhados não alcançam nenhuma pendência', () => {
    for (const dir of manifesto.compartilhadosSemBanco) {
      const alcance = [...fechamento([dir]).keys()];
      expect({
        dir,
        pendencias: alcance.filter((d) => pendentes.includes(d)),
      }).toEqual({ dir, pendencias: [] });
    }
  });
});
