# Entrega 023 — OCR na pilha em container do Jurídico

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 014](014-juridico-implantacao-container.md),
> [runbook operacional](../operations-runbook.md).

Status: implementado e verificado com o container subindo de verdade em
23/09/2026. **Pendente de validação do responsável.**

Branch `fix/juridico-ocr-na-pilha`, a partir de `docs/juridico-homologacao`.

## O problema

O `docker-compose.juridico.yml` (entrega 014) não tinha serviço de OCR, e o
worker herdava do `.env.juridico`:

```
PADDLEOCR_API_URL=http://localhost:8088
```

Esse valor está certo no desenvolvimento: o Jurídico roda por `turbo dev` na
máquina e alcança, pela porta publicada, o container de OCR do Contábil. Dentro
de um container ele está errado — `localhost` é o próprio worker, onde ninguém
escuta na 8088. Medido de dentro da rede da pilha:

```
health pelo nome do servico: 200
localhost de dentro do container: erro: URLError
```

Consequência: **na pilha, toda consulta de processo do eproc falharia no
captcha**, e a extração de documento que não vem como HTML de texto também
(`packages/judicial/src/document-ocr.ts`). PJe e DJEN não usam OCR e seguiriam
normais, o que torna a falha fácil de confundir com instabilidade do tribunal.

A verificação da entrega 014 não pegou isso porque não exercitou o eproc. O
defeito é meu.

## O que mudou

**Serviço próprio na pilha.** `juridico-ocr`, construído de
`apps/ocr/Dockerfile`, sem porta publicada: quem fala com ele é o worker, pela
rede interna do projeto. No desenvolvimento nada muda — lá o container do
Contábil continua sendo reaproveitado, que é a única infraestrutura
compartilhada permitida (guardrails 2.1, agora explícito quanto a isso valer só
no local).

**O worker aponta para o serviço.** `PADDLEOCR_API_URL: http://juridico-ocr:8088`
no Compose, sobrescrevendo o `.env.juridico`. A dependência é
`condition: service_started`, não `service_healthy`: PJe e DJEN não precisam de
OCR, e prender o worker inteiro à saúde dele pararia as duas consultas enquanto
o PaddleOCR baixa modelos.

**Carência no healthcheck.** O healthcheck da imagem não tem `start_period`, e
na primeira subida o container passou minutos baixando modelos — tempo
suficiente para ser marcado `unhealthy` fazendo trabalho normal. O Compose
sobrescreve com `start_period: 600s`. Os modelos ficam no volume
`juridico_ocr_models`.

**O OCR não recebe os segredos do Jurídico.** Sem `env_file`: só as quatro
variáveis que `apps/ocr/app/main.py` lê. O `.env.juridico` tem senha de banco,
JWT e segredo da Meta, que não têm o que fazer dentro de um container de OCR.

**`apps/ocr/Dockerfile.dockerignore`.** O contexto do build é a raiz do
monorepo; sem ele, o repositório inteiro ia para o daemon a cada build. Agora
só `apps/ocr` entra — conferido na imagem construída: `/app` tem `app`,
`tests` e `requirements.txt`, nada mais.

**`--env-file .env.juridico` na subida.** O Compose interpolava os `${...}` a
partir do `.env` da **raiz**, que é do Contábil: o `JURIDICO_POSTGRES_PASSWORD`
da pilha jurídica vinha do arquivo do outro produto (ou de nenhum, e a pilha
não subia). Com o `--env-file`, tudo sai do `.env.juridico`, como manda o
guardrails 3.1. As duas variáveis que só a pilha usa
(`JURIDICO_POSTGRES_PASSWORD`, `JURIDICO_PUBLIC_URL`) passaram a constar do
`examples/juridico/environment.example`.

## Verificação executada

| O que                                                | Resultado                                                                           |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `docker compose ... config --services`               | 6 serviços resolvem com `--env-file .env.juridico`                                  |
| Token que chega ao OCR                               | idêntico ao `PADDLEOCR_API_TOKEN` do `.env.juridico` (comparado sem imprimir)       |
| Build da imagem                                      | concluído; os 2 testes de `apps/ocr/tests` rodam dentro do build                    |
| Conteúdo da imagem                                   | `/app` = `app`, `tests`, `requirements.txt`                                         |
| Container no ar                                      | `healthy`, sem porta publicada no host                                              |
| `http://juridico-ocr:8088/health` de outro container | `200`                                                                               |
| `http://localhost:8088/health` de outro container    | `URLError` — o defeito corrigido                                                    |
| `POST /v1/ocr` de outro container                    | `401` sem token, `401` com token errado, `415` com o token do `.env.juridico`       |
| `docker-images.test.ts`                              | 9 testes; as 5 regras novas caem com mutação (URL, dependência, segredo no serviço) |

## O que **não** foi feito

- A pilha completa não foi subida: só o serviço de OCR, e depois derrubado. A
  subida completa continua sendo a da entrega 014, agora com `--env-file`.
- **Nenhum captcha real foi resolvido.** O que está provado é que o worker
  alcança o OCR e é aceito por ele. Resolver um captcha do eproc de verdade é o
  cenário 9a da homologação.
- O `apps/ocr` continua servindo os dois produtos no desenvolvimento local.
  Separá-lo de vez só faz sentido quando o repositório do Jurídico existir de
  fato (entrega 022).

## Como reverter

`git revert` do commit. O serviço de OCR sai da pilha e o worker volta a
herdar `localhost:8088` — com o defeito junto. Se a intenção for só não subir
o container, suba a pilha sem ele com
`docker compose ... up -d juridico-db juridico-api juridico-web juridico-worker juridico-nginx`,
ciente de que o eproc falha.
