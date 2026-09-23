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

// O captcha do eproc depende do PaddleOCR. No desenvolvimento local o
// Jurídico reaproveita o container do Contábil pela porta 8088 do host, mas
// na pilha em container o Contábil não existe e "localhost" é o próprio
// worker: ela precisa do serviço próprio (entrega 023).
describe('OCR na pilha do Jurídico', () => {
  const compose = readFileSync(
    resolve(raiz, 'docker-compose.juridico.yml'),
    'utf8',
  );

  // Sem dependência nova só para um teste: os serviços são as chaves de dois
  // espaços, então o bloco vai daí até a próxima chave no mesmo nível.
  function servico(nome: string) {
    const todas = compose.split('\n');
    const inicio = todas.findIndex((linha) => linha === `  ${nome}:`);
    expect(inicio).toBeGreaterThan(-1);
    const seguinte = todas.findIndex(
      (linha, indice) => indice > inicio && /^ {2}\S/.test(linha),
    );
    return todas
      .slice(inicio + 1, seguinte === -1 ? todas.length : seguinte)
      .join('\n');
  }

  test('a pilha tem o serviço de OCR', () => {
    expect(compose).toContain('juridico-ocr:');
    expect(compose).toContain('dockerfile: apps/ocr/Dockerfile');
    expect(compose).toContain('container_name: pacec-juridico-ocr');
  });

  test('o worker aponta para o serviço, não para o host', () => {
    expect(compose).toContain('PADDLEOCR_API_URL: http://juridico-ocr:8088');
    expect(compose).not.toContain('PADDLEOCR_API_URL: http://localhost:8088');
  });

  test('o worker não fica preso à saúde do OCR', () => {
    // PJe e DJEN não usam OCR: `service_healthy` aqui pararia as duas
    // consultas enquanto o PaddleOCR baixa modelos.
    const worker = servico('juridico-worker').split('\n');
    const dependencia = worker.findIndex(
      (linha) => linha === '      juridico-ocr:',
    );
    expect(dependencia).toBeGreaterThan(-1);
    expect(worker[dependencia + 1]?.trim()).toBe('condition: service_started');
  });

  test('o container de OCR não recebe os segredos do Jurídico', () => {
    // Sem os comentários: o que vale é a diretiva, e o comentário do serviço
    // explica justamente por que não há `env_file` ali.
    const ocr = servico('juridico-ocr')
      .split('\n')
      .filter((linha) => !linha.trim().startsWith('#'))
      .join('\n');
    expect(ocr).not.toContain('env_file');
    expect(ocr).toContain('PADDLEOCR_API_TOKEN');
    for (const segredo of [
      'JURIDICO_DATABASE_URL',
      'DATABASE_URL',
      'JURIDICO_JWT_SECRET',
      'ENCRYPTION_KEY',
    ])
      expect(ocr).not.toContain(segredo);
  });

  test('a imagem de OCR leva só apps/ocr', () => {
    const regras = linhas('apps/ocr/Dockerfile.dockerignore');
    expect(regras).toContain('**');
    const excecoes = regras.filter((regra) => regra.startsWith('!'));
    expect(excecoes).toEqual([
      '!apps/ocr/requirements.txt',
      '!apps/ocr/app/**',
      '!apps/ocr/tests/**',
    ]);
    for (const regra of ['.env', '.env.*', 'backups', '*.dump', '.secrets'])
      expect(regras).toContain(regra);
  });
});
