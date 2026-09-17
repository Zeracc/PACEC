import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from 'bun:test';

import { leadConversationHref } from './lead-links';

const root = join(import.meta.dir, '..', '..');
const appDir = join(root, 'app');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}

// Links internos escritos como `href="/x"`, `href={`/x/${id}`}` ou
// `href: '/x'` (itens de menu e atalhos do Painel).
function internalLinks(source: string): string[] {
  const pattern = /href(?:=\{?|:\s*)(["'`])(\/[^"'`]*)\1/g;
  return [...source.matchAll(pattern)].map((match) => match[2]!);
}

// Resolve o caminho na árvore do App Router: grupos `(nome)` não entram na
// URL e `[param]` aceita qualquer segmento.
function pageExists(path: string): boolean {
  const segments = path.split(/[?#]/)[0]!.split('/').filter(Boolean);
  function walk(dir: string, rest: string[]): boolean {
    const children = readdirSync(dir).filter((name) =>
      statSync(join(dir, name)).isDirectory(),
    );
    if (
      children.some(
        (name) => /^\(.+\)$/.test(name) && walk(join(dir, name), rest),
      )
    )
      return true;
    if (!rest.length) return existsSync(join(dir, 'page.tsx'));
    const [segment, ...next] = rest;
    return children.some(
      (name) =>
        (name === segment || /^\[.+\]$/.test(name)) &&
        walk(join(dir, name), next),
    );
  }
  return walk(appDir, segments);
}

test('todo link interno do painel leva a uma página existente', () => {
  const broken = [
    ...sourceFiles(appDir),
    ...sourceFiles(join(root, 'src')),
  ].flatMap((file) =>
    internalLinks(readFileSync(file, 'utf8'))
      .filter((link) => !pageExists(link.replace(/\$\{[^}]*\}/g, 'x')))
      .map((link) => `${file.slice(root.length + 1)} → ${link}`),
  );
  expect(broken).toEqual([]);
});

test('lead abre a conversa dele, página que existe no Jurídico', () => {
  expect(leadConversationHref('0b8c')).toBe('/conversations?lead=0b8c');
  expect(pageExists(leadConversationHref('0b8c'))).toBe(true);
  // O detalhe de lead do Contábil nunca existiu no Jurídico.
  expect(pageExists('/leads/0b8c')).toBe(false);
});
