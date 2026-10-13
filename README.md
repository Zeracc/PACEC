# PACEC Jurídico

Plataforma em desenvolvimento para escritórios de advocacia: atendimento,
clientes, processos, agenda e acompanhamento de intimações em um painel.
Projeto de portfólio construído com **TypeScript, Bun, Next.js, React, NestJS,
Prisma e PostgreSQL**, organizado em monorepo com Turborepo.

**Status: MVP em testes, ainda sem homologação para produção.** É possível
criar seu próprio escritório e administrador e explorar o painel localmente,
sem conectar WhatsApp ou consultar tribunais. O PACEC Contábil também está
em desenvolvimento.

## Funcionalidades

- Login com cookies HTTP-only, equipe, papéis e isolamento por escritório.
- Cadastro de clientes, leads, funil e conversas com atendimento humano.
- Processos, contatos autorizados, consultas e comparação de snapshots.
- Intimações do DJEN por OAB, alertas e revisão do aviso antes do envio.
- Agenda e catálogo de serviços com permissões administrativas específicas.
- WhatsApp por escritório, com tokens criptografados, opt-out e auditoria.
- Worker com fila PostgreSQL, retry, lease e proteção contra reenvio incerto.

## Imagens da aplicação

**Tela de acesso**

![Tela de login do PACEC Jurídico](docs/images/juridico-login.png)

**Painel de acompanhamento**

![Painel do PACEC Jurídico com indicadores e atendimento da equipe](docs/images/juridico-painel.png)

Capturas do ambiente de demonstração, com dados fictícios. As imagens fazem
parte do repositório e aparecem diretamente no GitHub.

## 1. Clonar e instalar

Requisitos: Git, **Bun 1.3.14**, Docker Desktop/Engine com Compose e portas
`3101`, `3102`, `5544` livres. O worker completo também usa **Node.js 24**.
Os comandos de configuração abaixo usam PowerShell; os comandos Bun e Docker
também funcionam no Linux/macOS.

```bash
git clone https://github.com/Zeracc/PACEC.git
cd PACEC
bun install --frozen-lockfile
```

A instalação gera o cliente Prisma automaticamente. Se necessário,
execute `bun run db:generate` novamente.

## 2. Criar sua configuração local

```powershell
Copy-Item examples/juridico/environment.example .env.juridico
```

No Linux/macOS: `cp examples/juridico/environment.example .env.juridico`.
Edite **somente `.env.juridico`**. Esse arquivo é ignorado pelo Git e pelo
contexto Docker; não deve ser enviado junto com o projeto.

| Variável                                 | O que preencher                                                |
| ---------------------------------------- | -------------------------------------------------------------- |
| `JURIDICO_DATABASE_URL` e `DATABASE_URL` | A mesma URL do seu banco jurídico, conforme a próxima seção    |
| `JURIDICO_JWT_SECRET`                    | Segredo aleatório próprio, com pelo menos 32 caracteres        |
| `ENCRYPTION_KEY`                         | Chave própria, de 32 bytes em base64                           |
| `JURIDICO_ADMIN_EMAIL`                   | E-mail que você usará para entrar                              |
| `JURIDICO_ADMIN_PASSWORD`                | Senha inicial escolhida por você, com pelo menos 12 caracteres |
| `JURIDICO_OFFICE_NAME`                   | Nome do seu escritório de teste                                |

Para gerar um segredo/chave, execute o comando abaixo **separadamente para cada
variável** e copie o resultado para o arquivo local:

```bash
bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Para a avaliação inicial do painel, defina:

```dotenv
NODE_ENV=development
JURIDICO_ENABLE_TJMG=false
JURIDICO_ENABLE_EPROC=false
JURIDICO_ENABLE_DJEN=false
JURIDICO_ENABLE_WHATSAPP=false
```

Mantenha as origens locais do exemplo: painel `http://localhost:3102` e API
`http://localhost:3101`. `META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN` não
são usados enquanto o WhatsApp está desativado; preencha-os com a configuração
do seu aplicativo Meta somente quando for habilitar essa integração.

## 3. Preparar um banco novo

Inicie Docker e confira `docker ps -a`. O container local do banco jurídico
é independente e não é criado automaticamente ao instalar dependências.
O roteiro abaixo é exclusivo para **banco novo, vazio e descartável**.
Se o container ou volume já existir com dados, siga o
[runbook](docs/operations-runbook.md#desenvolvimento-local-jurídico-em-clone-novo)
e faça backup antes de aplicar migrations.

Escolha uma senha local para o PostgreSQL. Substitua `SUA_SENHA_LOCAL` no
comando e nas **duas** URLs do `.env.juridico`:

```dotenv
JURIDICO_DATABASE_URL=postgresql://juridico:SUA_SENHA_LOCAL@127.0.0.1:5544/pacec_juridico?schema=public
DATABASE_URL=postgresql://juridico:SUA_SENHA_LOCAL@127.0.0.1:5544/pacec_juridico?schema=public
```

Caracteres reservados da senha precisam ser codificados na URL. Nunca use a
senha de exemplo em um ambiente público.

```bash
docker run -d --name pacec-juridico-db -e POSTGRES_USER=juridico -e POSTGRES_PASSWORD=SUA_SENHA_LOCAL -e POSTGRES_DB=pacec_juridico -p 127.0.0.1:5544:5432 -v pacec_juridico_data:/var/lib/postgresql/data postgres:17-alpine
docker exec pacec-juridico-db pg_isready -U juridico -d pacec_juridico
```

Espere o banco aceitar conexões. Antes de migrar, confirme que o alvo exibido
é `localhost:5544/pacec_juridico`, equivalente ao loopback `127.0.0.1`:

```bash
bun run juridico:db:deploy
bun run juridico:migrate
```

## 4. Criar seu usuário e entrar

Com as variáveis de administrador preenchidas e o banco **ainda vazio**, execute
uma única vez:

```bash
bun run juridico:bootstrap
```

Isso cria seu escritório, o funil inicial e um usuário **Administrador**, com
papel `OWNER`. A senha é gravada como hash. Não existe conta de acesso pessoal
do mantenedor nem uma senha padrão necessária para entrar: use o e-mail e a
senha que você escolheu no `.env.juridico`.

Depois do bootstrap, remova a linha `JURIDICO_ADMIN_PASSWORD` do arquivo local
e guarde sua senha em um gerenciador. A API não precisa dessa variável para
autenticar. Não repita o bootstrap para criar outros usuários.

Inicie somente API e painel, sem consultas ou envios externos:

```bash
bun --env-file=.env.juridico run turbo dev --filter=@pacec/juridico-api --filter=@pacec/juridico-web
```

| Acesso         | URL                          |
| -------------- | ---------------------------- |
| Login e painel | <http://localhost:3102>      |
| API            | <http://localhost:3101>      |
| Swagger local  | <http://localhost:3101/docs> |

Entre no painel com o e-mail e a senha do bootstrap. Para criar outros acessos,
abra **Equipe → Acessos → Criar acesso** e informe nome, e-mail, senha inicial
de 12 ou mais caracteres e papel. Todos pertencem ao escritório autenticado.

## 5. Começar a testar

1. Entre com seu administrador e explore o Painel.
2. Cadastre um cliente de demonstração usando dados fictícios.
3. Confira o funil, crie acessos de equipe e explore a agenda.
4. Cadastre um processo fictício para conhecer a tela e os vínculos de contato.
5. Consulte os contratos HTTP no Swagger. Requisições de alteração precisam de
   sessão e do header `Origin: http://localhost:3102`, inclusive o login.

O banco começa sem clientes, conversas, processos, OABs ou conexões WhatsApp
do mantenedor. Não é restaurado um dump. Telas como Intimações e Conversas
começam vazias; dados externos só chegam após sua configuração.

Nesse modo, o worker está desligado: consultas ficam sem processamento e
nenhuma mensagem é enviada. Um número CNJ fictício não produz uma resposta
real de tribunal. A aprovação de vínculo no painel registra uma verificação
feita pela equipe; CPF e CNJ não comprovam identidade.

**Catálogo e Escritórios:** são funções do administrador do sistema. Para
avaliá-las em seu banco de teste, obtenha o `id` do seu usuário em `GET /auth/me`
com sua sessão, adicione-o a `JURIDICO_SYSTEM_ADMIN_USER_IDS` no `.env.juridico`
e reinicie a API. Ter papel `OWNER` sozinho não concede essas funções.

Para parar, encerre o terminal com `Ctrl+C` e execute
`docker stop pacec-juridico-db`. Para retomar, execute
`docker start pacec-juridico-db` e o mesmo comando de API/painel.
Não apague volumes para reiniciar a aplicação.

## 6. Configurar suas integrações

**Números e acessos WhatsApp não ficam todos no `.env.juridico`.** A separação
é a seguinte:

| Local                                                     | Configuração                                                                                            |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `.env.juridico` local                                     | Banco, JWT, chave de criptografia, segredos do aplicativo Meta, origens e opções de execução            |
| Banco jurídico, via **Configurações → Conectar WhatsApp** | Provedor, Phone Number ID, WABA ID, token, versão Graph, template ou URL/segredo Uazapi, por escritório |
| Banco jurídico, via **Equipe**                            | Usuários e hashes de senha; OABs cadastradas por você                                                   |
| Banco jurídico, via **Clientes/Processos**                | Contatos, telefones, processos e vínculos cadastrados por você                                          |

O token WhatsApp é criptografado com `ENCRYPTION_KEY`; o segredo de webhook
Uazapi é armazenado como hash. A listagem de conexões não devolve esses segredos.
Os números de telefone dos contatos são dados de cadastro, não variáveis de
ambiente. Nada disso vem preenchido ao clonar e criar um banco vazio.

### WhatsApp: Meta ou Uazapi

1. Use sua própria conta e instância de teste do provedor.
2. Em **Configurações → Conectar WhatsApp**, escolha o provedor e cadastre
   suas credenciais. Para Meta, o identificador externo é o **Phone Number ID**,
   não o número de telefone. Informe WABA ID e versão Graph suportada pelo seu
   aplicativo. Para Uazapi, informe URL HTTPS, identificador, token e segredo
   de webhook próprio de 16 ou mais caracteres, usando letras, números, `_` ou `-`.
3. Para Meta, configure no `.env.juridico` o `META_APP_SECRET` do seu aplicativo
   e o `META_WEBHOOK_VERIFY_TOKEN` escolhido por você. Não use token global
   de escritório em variável de ambiente.
4. Configure seu callback HTTPS conforme o modo de acesso:

   | Entrada                 | Meta                          | Uazapi                                                |
   | ----------------------- | ----------------------------- | ----------------------------------------------------- |
   | API direta              | `/webhooks/juridico/meta`     | `/webhooks/juridico/uazapi/<instancia>/<segredo>`     |
   | Proxy da pilha jurídica | `/api/webhooks/juridico/meta` | `/api/webhooks/juridico/uazapi/<instancia>/<segredo>` |

5. Ative `JURIDICO_ENABLE_WHATSAPP=true`, reinicie e execute o roteiro de
   [homologação](docs/juridico-homologation.md) com participantes consentidos.

O envio depende do worker completo descrito abaixo. Fora da janela de 24 horas,
é necessário template aprovado. Opt-out e autorização por processo continuam
obrigatórios. Publicação, túnel, domínio e operação seguem o
[runbook canônico](docs/operations-runbook.md#pacec-jurídico-pilha-própria).

### Consultas, DJEN e worker completo

Para homologar consultas reais, instale Node.js 24 e Chromium:

```bash
bunx playwright install chromium
```

Defina `JURIDICO_ENABLE_TJMG=true` e execute `bun run dev:juridico`.
Esse comando inicia API, painel e worker; o worker recusa iniciar com TJMG
desativado. O DJEN é habilitado separadamente por `JURIDICO_ENABLE_DJEN=true`
e utiliza as OABs cadastradas em Equipe. O eproc exige
`JURIDICO_ENABLE_EPROC=true` e serviço PaddleOCR configurado. Veja
[runtime jurídico](docs/juridico-runtime.md) e a seção OCR do runbook antes
de ativar esses recursos. Produção permanece bloqueada até a homologação.

## Qualidade e solução de problemas

Com Docker iniciado, dependências instaladas e `.env.juridico` preparado:

```bash
bun run format:check
bun run check
```

O build verifica todo o monorepo. Para compilar o outro painel, o processo precisa
também da URL pública `NEXT_PUBLIC_API_URL=http://localhost:3001`. Você pode
defini-la somente no ambiente do comando, sem criar outro arquivo de segredos:

```powershell
$env:NEXT_PUBLIC_API_URL='http://localhost:3001'
bun run check
```

No Linux/macOS: `NEXT_PUBLIC_API_URL=http://localhost:3001 bun run check`.
`bun run test:juridico` executa a suíte específica. Os testes usam PostgreSQL
descartável na porta `5433`; não configure URLs de teste para bancos reais.

| Problema                        | Verificação                                                                   |
| ------------------------------- | ----------------------------------------------------------------------------- |
| Docker indisponível             | Inicie Docker Desktop/Engine e confira `docker info`.                         |
| Banco indisponível              | Confira `docker ps -a`, a porta 5544 e `pg_isready`.                          |
| Login falha                     | Use o e-mail e senha escolhidos no bootstrap; confira o banco alvo.           |
| Porta 3101/3102 ocupada         | Encerre o processo anterior antes de iniciar outra execução.                  |
| Worker recusa iniciar           | Use o modo API/painel para avaliação offline ou habilite TJMG em homologação. |
| Alteração de pacote não aparece | Reinicie API e worker após alterar pacotes do workspace.                      |

## Privacidade

Arquivos `.env`, `.env.juridico`, segredos, dumps, logs e dados locais não devem
ser versionados ou compartilhados. O repositório fornece um arquivo de exemplo
com placeholders; cada pessoa cria suas próprias credenciais e um banco novo.
Fixtures de teste usam valores sintéticos; não use seus identificadores para
consultar pessoas ou processos reais.

Antes de publicar alterações, confira `git status` e nunca adicione arquivos
ignorados com `git add -f`. Remover um segredo do arquivo atual não o elimina
dos commits anteriores: se houver exposição, rotacione-o e revise o histórico.

O CI inclui uma varredura de segredos com Gitleaks. A configuração mantém as
regras padrão e limita as exceções a fixtures públicas conhecidas e exemplos
documentados; arquivos de teste inteiros não são ignorados. Com Gitleaks
instalado, você também pode executar `gitleaks git --redact --log-opts=--all`.
O CI também bloqueia arquivos reais de ambiente, dumps, chaves privadas e
artefatos locais encontrados no histórico Git.

- [Guardrails e decisões do projeto](guardrails.md)
- [Runbook operacional](docs/operations-runbook.md)
- [Runtime jurídico](docs/juridico-runtime.md)
- [Homologação jurídica](docs/juridico-homologation.md)
- [Guia de contribuição](CONTRIBUTING.md)

Licença [MIT](LICENSE).
