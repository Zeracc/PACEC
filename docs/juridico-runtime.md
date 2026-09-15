# PACEC Jurídico — piloto independente

## O que esta entrega permite

Instâncias próprias de painel (3100), API (3101) e worker. O painel autentica a
equipe, cadastra contatos e processos TJMG, registra autorização manual de
identidade/telefone, revoga vínculos e solicita consultas. O worker consulta
a fonte pública por número CNJ e persiste snapshots completos e comparações.
Não usa CPF como prova de identidade.

A consulta por WhatsApp e o resumo factual estão implementados e aguardam
homologação real. Veja [entrega 002](entregas/002-juridico-whatsapp.md) para
configuração, critérios de aceite e reversão. Agenda/OCR no painel jurídico,
atendimento geral e publicação de produção ainda estão pendentes.
O worker deste produto não consome a outbox contábil nem inicia OCR contábil.
NODE_ENV=production é recusado nesta fase de homologação.

Ao receber a primeira mensagem, o webhook jurídico também cria ou reaproveita
o contato no CRM, registra um lead `NEW` na primeira etapa do funil e abre a
conversa para atendimento. Isso torna a entrada visível imediatamente em
Painel, Clientes, Funil e Conversas, sem conceder acesso a processo algum. A
migration `005_crm_inbound_sync.sql` recupera remetentes recebidos antes dessa
sincronização.

O WhatsApp jurídico resolve `UAZAPI` ou `META_CLOUD` pelo cadastro
`WhatsAppInstance` da organização. Phone Number ID, WABA, token criptografado,
versão da Graph API e template jurídico opcional são cadastrados uma vez em
Configurações > Conectar WhatsApp e reutilizados pelo PACEC Jud. Para Meta, o
callback é `https://SEU_HOST/webhooks/juridico/meta`; o GET usa o
`META_WEBHOOK_VERIFY_TOKEN` global e o POST valida a assinatura com o
`META_APP_SECRET` global. Esses dois segredos identificam a aplicação PACEC na
Meta; `ENCRYPTION_KEY` protege os tokens persistidos. Nenhum deles é repetido
por escritório.

Dentro da janela de 24 horas, o worker responde com texto livre. Fora dela,
exige o template `UTILITY` opcional configurado na conexão do escritório; ele
precisa estar aprovado e no idioma configurado. Sem template aprovado, a
entrega fica `BLOCKED`, cria uma pendência humana e não é enviada
automaticamente.

## Estrutura

- apps/api, apps/web, apps/worker: produto contábil existente.
- apps/juridico-api: composição jurídica NestJS, sem módulos contábeis.
- apps/juridico-web: painel jurídico Next.js.
- apps/juridico-worker: fila exclusiva de consultas.
- packages/auth: autenticação compartilhada; arquivos antigos são reexports.
- packages/judicial: contratos, autorização e comparação.
- packages/judicial-store: tabelas e repositório judicial no PostgreSQL.
- packages/tjmg-collector: navegador Playwright, sem runner de testes.

Cada produto deve ter banco, domínio, instância WhatsApp e segredos próprios.
O schema public do banco jurídico recebe as migrações existentes para reutilizar
Organization, User, Session, Contact e auditoria. Isso cria também tabelas
operacionais atualmente não utilizadas pelo Jurídico; não registra APIs
contábeis nem compartilha os registros com o banco contábil.
A separação futura do schema comum é uma migração própria, não está implícita
nesta entrega. As tabelas novas ficam no schema judicial, instalado apenas no
banco jurídico.

## Inicialização local (PowerShell)

Crie antes um PostgreSQL exclusivo para o Jurídico. Exemplo de porta: 5544.
Não aponte os comandos seguintes ao banco do PACEC Contábil.

1. Copie examples/juridico/environment.example para .env.juridico.
2. Preencha as duas URLs com o mesmo banco jurídico e escolha segredos próprios.
3. Execute na raiz:

```powershell
bun install
bun --env-file=.env.juridico run db:deploy
bun run juridico:migrate
bun run juridico:bootstrap
bunx playwright install chromium
bun run dev:juridico
```

O bootstrap cria um escritório e um administrador; use uma única vez.
Não use o seed contábil para configurar este produto.
Acesse http://localhost:3100. O Swagger está em http://localhost:3101/docs.
O dev contábil continua usando bun run dev; ele não inicia as apps jurídicas.
Para evitar conflito de cookies em desenvolvimento, use os painéis em perfis
de navegador diferentes. Na implantação futura, use domínios distintos.

## Homologação

1. Entre com o administrador criado.
2. Cadastre um contato e um processo autorizado para teste.
3. Após verificar por meio confiável a identidade e o telefone, marque a
   confirmação e aprove o vínculo no processo.
4. Clique em Consultar e atualize os resultados após o worker terminar.
5. Repita: sem mudança da fonte, a comparação deve indicar Sem novidades.
6. Revogue o vínculo e confirme que não permite outra consulta.
7. Confira isolamento entre escritórios e rejeição de leitura sem sessão.

O formulário permite registrar a confirmação feita pela equipe; não executa
verificação documental automática. Não ofereça essa aprovação ao cliente final.
A consulta por número ainda requer homologação real no TJMG; o protótipo
anterior foi homologado pelo usuário com pesquisa inicial por CPF.
Se o portal apresentar CAPTCHA, a coleta pode falhar/aguardar interação no modo
visível. Falhas nunca são gravadas como ausência de novidades.

## Persistência e execução

Solicitações têm chave idempotente, até três tentativas, intervalo de retry,
lease de 60 segundos renovado a cada 15 segundos e timeout de 180 segundos.
O worker executa uma consulta por vez. Só pode persistir resultado com lease
vigente e autorização válida. Mudança do telefone ou opt-out bloqueia o vínculo.
Revogação cancela solicitações pendentes/em execução; resultado cancelado não
substitui o histórico. Apenas snapshots completos viram referência.

Documentos ficam como texto no snapshot JSONB nesta fase. Ainda não há ciclo de
retenção nem armazenamento documental externo jurídico; definir ambos antes
da produção. A API de leitura atual é exclusiva para equipe autenticada.
O envio ao cliente revalida a concessão imediatamente antes da tentativa e
mantém estado de entrega separado do estado de coleta.

## Verificações

```powershell
bun run --filter @pacec/judicial test
bun run --filter @pacec/juridico-worker test
bun run --filter @pacec/judicial-store test
bun run --filter @pacec/auth test
bun run check
```

Os testes SQL usam PGlite em memória e aplicam as migrações reais, sem exigir
banco externo. Ainda é necessário homologar concorrência
entre processos em PostgreSQL real, CAPTCHA e coleta com outros processos.
