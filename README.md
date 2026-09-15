# PACEC

> **Antes de desenvolver, corrigir ou implantar, leia [guardrails.md](guardrails.md).**

> **Status: MVP em testes.** O PACEC ainda não está homologado para operação
> real. Não utilize dados de clientes, credenciais reais ou envio de mensagens
> em produção sem concluir o roteiro de homologação.

## Testar o piloto agora

O roteiro operacional único é o
[runbook de execução](docs/operations-runbook.md). Escolha o comando pela forma
de acesso, sem misturar piloto e produção:

| Situação                                                | Comando                                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Primeira subida do banco piloto                         | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1 -Initialize`  |
| Piloto sem domínio, com URL pública temporária          | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot-quick-tunnel.ps1` |
| Piloto somente local                                    | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1`              |
| Piloto com domínio e Published application webhook-only | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1 -WithTunnel`  |

Na primeira execução, preencha as variáveis `PILOT_*` indicadas no runbook e
use `-Initialize` uma única vez. Nas execuções seguintes, não use essa opção.

Enquanto não houver domínio, o comando correto é
`start-pilot-quick-tunnel.ps1`. Ele sobe e valida o Docker, cria backup, aplica
migrações, abre um Quick Tunnel, espera a publicação no DNS autoritativo e só
então atualiza e relê o webhook da Uazapi. A URL muda quando um Tunnel novo é
criado e não possui garantia de disponibilidade.

O Quick Tunnel publica temporariamente a aplicação completa, inclusive painel,
login e APIs. Use apenas em teste controlado. Um token de Tunnel nomeado não
gera uma URL fixa sozinho: também são necessários um domínio com DNS
autoritativo na Cloudflare e uma Published application. Nesse modo futuro, o
hostname do webhook deve apontar para a entrada isolada `8081`, não para o
painel em `8080`.

Para acesso somente local, execute:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1
```

Depois, abra a porta informada pelo script (`PILOT_HTTP_PORT`, padrão
<http://localhost:8080>). Na stack Docker, a porta `3000` é interna.

> Para o piloto Uazapi, não execute `docker compose` sem `-p pacec-pilot` e sem
> `docker-compose.pilot.yml`: o Compose base usa outro banco e provider mock.

PACEC é uma plataforma de automação comercial para escritórios contábeis. Ela
centraliza contatos e conversas de WhatsApp, qualifica leads, organiza o funil
comercial e permite que uma pessoa assuma o atendimento quando necessário.

O repositório contém a implementação técnica do MVP. A validação com um
escritório piloto, uma instância real de WhatsApp e dados reais ainda é uma
etapa pendente.

<img width="1913" height="908" alt="image" src="https://github.com/user-attachments/assets/d22bca5c-a391-473f-bde1-543c3dcf0b90" />
<img width="1916" height="909" alt="image" src="https://github.com/user-attachments/assets/d5cf3de9-eddb-42e6-ab55-357482cf205f" />

## O que o MVP já implementa

- autenticação, papéis de acesso e isolamento por organização;
- contatos, conversas, mensagens, notas e atendimento humano;
- qualificação guiada de leads, funil comercial e histórico de movimentações;
- sequências de follow-up processadas por worker, com retry e dead letter;
- dashboard, indicadores e painel operacional em Next.js;
- integração desacoplada de WhatsApp: provider `mock` para desenvolvimento e
  adapter Uazapi preparado para homologação;
- webhook idempotente, fila transacional de saída, auditoria, opt-out e
  exportação de dados;
- opt-in auditável, janela obrigatória de 24 horas e circuit breaker persistente
  por qualidade para envios Uazapi;
- preços versionados, propostas por WhatsApp, registro de venda e pagamento
  manual;
- classificação de documentos recebidos e fronteira configurável de OCR;
- processos de abertura com checklist instanciado, pendência documental ativa,
  histórico, responsável e prazo;
- OCR local/mock assíncrono para RG/CNH e comprovante de endereço, sempre com
  revisão humana antes da aprovação;
- anexos opcionais em R2/S3, com segregação por organização e URLs assinadas;
- imagens Docker, CI, roteiro de staging e scripts de backup criptografado.

## Limites atuais

Este projeto deve ser tratado como software em avaliação. Antes de oferecê-lo
para uso operacional, ainda é necessário:

1. criar um ambiente de homologação isolado;
2. configurar secrets, R2 e uma instância Uazapi exclusivos desse ambiente;
3. executar e registrar os 18 cenários do [roteiro do piloto](docs/pilot-homologation.md);
4. corrigir falhas bloqueantes ou altas encontradas;
5. obter a aprovação do escritório piloto.

Para testes puramente locais, use o provider `mock`. Um piloto Uazapi deve usar
número, banco e participantes consentidos exclusivos, seguir os controles de
segurança descritos em [docs/uazapi.md](docs/uazapi.md) e não deve ser entendido
como uma integração oficial ou livre de risco externo.

## Arquitetura

```text
apps/
├── web/       Painel operacional em Next.js
├── api/       API HTTP, autenticação, regras de negócio e webhooks (NestJS)
└── worker/    Processamento de outbox e follow-ups

packages/
├── config/    Validação de ambiente e criptografia de secrets
├── contracts/ Contratos compartilhados
├── database/  Prisma, migrações, seed e repositórios
├── logger/    Logs estruturados com mascaramento de dados sensíveis
└── ui/        Componentes compartilhados
```

Stack principal: TypeScript, Bun, Next.js, NestJS, PostgreSQL, Prisma, Docker
e Turborepo.

## Desenvolvimento local com provider mock

Esta seção descreve o desenvolvimento com `bun run dev`, não a produção Docker
com Uazapi real.

### Pré-requisitos

- [Bun](https://bun.sh/) 1.3 ou superior;
- Docker Desktop com Docker Compose;
- portas locais `3000`, `3001`, `5432` e `5433` disponíveis.

### Instalação

```powershell
Copy-Item .env.example .env
bun install
bun run db:up
bun run db:deploy
bun run db:seed
bun run dev
```

Após iniciar, acesse:

| Serviço      | Endereço                       |
| ------------ | ------------------------------ |
| Painel web   | <http://localhost:3000>        |
| API          | <http://localhost:3001>        |
| Swagger      | <http://localhost:3001/docs>   |
| Health check | <http://localhost:3001/health> |
| Readiness    | <http://localhost:3001/ready>  |

O seed cria exclusivamente para desenvolvimento:

```text
E-mail: admin@pacec.local
Senha: pacec-demo-password
```

Essas credenciais são públicas e previsíveis por design; jamais as use em
homologação ou produção.

## Configuração e segurança

1. Copie `.env.example` para `.env` e ajuste somente o arquivo local.
2. Nunca faça commit de `.env`, `.env.local` ou de chaves, tokens e dumps. Os
   padrões `.env` e `.env.*` já são ignorados pelo Git e pelo Docker.
3. Em staging/produção, injete secrets pelo ambiente ou gerenciador de
   segredos. Não use os valores de exemplo, as credenciais do banco local nem
   a senha do seed.
4. Não exponha variáveis `UAZAPI_TOKEN`, `R2_SECRET_ACCESS_KEY`,
   `JWT_SECRET`, `ENCRYPTION_KEY` ou `*_WEBHOOK_SECRET` no frontend. Apenas
   `NEXT_PUBLIC_*` é incluído no bundle do navegador.

O `.env.example` traz nomes e placeholders, nunca chaves reais. A lista e os
requisitos de cada variável estão no próprio arquivo.

Se encontrar uma vulnerabilidade ou segredo exposto, **não abra uma issue
pública com o valor**. Remova/rotacione o segredo imediatamente e use um canal
privado com o mantenedor do repositório.

## Comandos úteis

| Objetivo                                  | Comando                                       |
| ----------------------------------------- | --------------------------------------------- |
| Iniciar banco local e de testes           | `bun run db:up`                               |
| Criar/aplicar migração de desenvolvimento | `bun run db:migrate -- --name minha_migracao` |
| Aplicar migrações existentes              | `bun run db:deploy`                           |
| Popular dados de demonstração             | `bun run db:seed`                             |
| Executar aplicações em desenvolvimento    | `bun run dev`                                 |
| Verificar lint, tipos e build             | `bun run check`                               |
| Verificar formatação                      | `bun run format:check`                        |
| Rodar testes de banco                     | `bun run test:database`                       |
| Rodar testes de autenticação              | `bun run test:auth`                           |
| Rodar testes de WhatsApp                  | `bun run test:whatsapp`                       |
| Rodar testes do fluxo comercial           | `bun run test:commercial`                     |
| Rodar regras de processo e OCR local      | `bun run test:processes`                      |
| Rodar testes do worker                    | `bun run test:worker`                         |

`bun run db:reset` apaga o banco de desenvolvimento local. Não o execute em
ambientes compartilhados.

## Executar o ambiente Docker base com provider mock

Esta opção cria o ambiente Docker de desenvolvimento com outro banco e provider
WhatsApp `mock`. Ela não deve ser usada para operar o piloto Uazapi.

```bash
docker compose --profile full up -d --build
docker compose exec api bun run --filter @pacec/database migrate:deploy
```

Abra <http://localhost:8080>. O proxy encaminha `/api` para a API e as demais
rotas para o painel web.

As instruções de VM, domínio, Cloudflare Tunnel, backup, Uazapi e primeira
subida estão no [guia de produção](docs/production.md). Deploy externo, DNS,
webhooks e envio de mensagens reais devem ocorrer somente após autorização e
homologação.

O deploy de staging suportado deve ser executado com:

```bash
IMAGE_TAG=<tag-imutável> sh scripts/deploy-staging.sh
```

O script exige backup criptografado confirmado antes de aplicar migrações. Não
substitua esse fluxo por `docker compose up` manual em um ambiente real.

## Documentação

- [Runbook operacional canônico: piloto e produção](docs/operations-runbook.md)
- [Produção: VM, domínio, Cloudflare, secrets e ativação](docs/production.md)
- [Integração com Uazapi](docs/uazapi.md)
- [Roteiro de homologação](docs/pilot-homologation.md)
- [Automação WhatsApp, agenda e follow-ups](docs/mvp-whatsapp-automation.md)
- [Propostas, pagamento, documentos e OCR](docs/POS_FECHAMENTO.md)
- [Plano de produto e arquitetura](docs/context.md)
- [Briefing do site institucional](docs/institutional-site-brief.md)
- [Guia de contribuição](CONTRIBUTING.md)

## Contribuição

Contribuições são bem-vindas durante a fase de MVP. Leia o
[guia de contribuição](CONTRIBUTING.md) antes de abrir uma pull request e
execute, no mínimo:

```bash
bun run format:check
bun run check
```

## Licença

Este projeto é distribuído sob a [licença MIT](LICENSE).
