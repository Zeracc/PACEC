import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, test } from 'bun:test';

// Nada do Contábil sobe com o Jurídico (entrega 014). As três imagens copiam
// o monorepo (`COPY . .`), então o que as protege é o Dockerfile.dockerignore
// de cada uma — o .dockerignore da raiz pertence às imagens do Contábil.
const raiz = resolve(import.meta.dirname, '../../..');
const apps = ['juridico-api', 'juridico-web', 'juridico-worker'];

function linhas(caminho: string) {
  return readFileSync(resolve(raiz, caminho), 'utf8')
    .split('\n')
    .map((linha) => linha.trim())
    .filter((linha) => linha && !linha.startsWith('#'));
}

describe('imagens do Jurídico', () => {
  test('as três usam o mesmo arquivo de exclusão', () => {
    const [primeiro, ...outros] = apps.map((app) =>
      linhas(`apps/${app}/Dockerfile.dockerignore`),
    );
    for (const outro of outros) expect(outro).toEqual(primeiro);
  });

  test('o código do Contábil fica de fora; só o package.json entra', () => {
    const regras = linhas('apps/juridico-api/Dockerfile.dockerignore');
    for (const app of ['api', 'web', 'worker']) {
      expect(regras).toContain(`apps/${app}/**`);
      // Exigido pelo `bun install --frozen-lockfile` do monorepo.
      expect(regras).toContain(`!apps/${app}/package.json`);
    }
    expect(regras).toContain('apps/ocr/**');
    expect(regras).toContain('docs/');
    // Desde a entrega 017 o banco e o auth do schema único são só do Contábil.
    for (const pacote of ['database', 'auth']) {
      expect(regras).toContain(`packages/${pacote}/**`);
      expect(regras).toContain(`!packages/${pacote}/package.json`);
    }
    // O client Prisma é gerado dentro da imagem, nunca copiado da máquina.
    expect(regras).toContain('**/generated');
  });

  test('segredos, dumps e backups nunca entram', () => {
    const regras = linhas('apps/juridico-api/Dockerfile.dockerignore');
    for (const regra of ['.env', '.env.*', 'backups', '*.dump', '.secrets'])
      expect(regras).toContain(regra);
    // Nenhuma exceção reabre um arquivo de ambiente.
    expect(regras.filter((regra) => regra.startsWith('!.env'))).toEqual([]);
  });

  test('o Compose constrói com esses Dockerfiles', () => {
    const compose = readFileSync(
      resolve(raiz, 'docker-compose.juridico.yml'),
      'utf8',
    );
    for (const app of apps)
      expect(compose).toContain(`dockerfile: apps/${app}/Dockerfile`);
  });
});
