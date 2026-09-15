# WhatsApp por cliente: UAZAPI e Meta Cloud

Implementado no PACEC principal (`apps/api`, `apps/worker`, `apps/web`). O módulo Jurídico tem uma integração independente em `packages/judicial-whatsapp`; esta configuração não o altera.

## Configuração

1. Aplicar as migrations `20260914120000_meta_cloud` e `20260914150000_uazapi_per_client_webhook_secret` e gerar o Prisma Client antes de iniciar API e worker:

   ```sh
   bun run db:deploy
   bun run db:generate
   ```

2. Configurar API e worker com `WHATSAPP_PROVIDER=per_client`. O modo `mock` continua sendo exclusivamente simulado; `uazapi` continua aceito por compatibilidade. O provedor real é selecionado pela instância vinculada à conversa, dentro da organização.
3. Configurar a mesma `ENCRYPTION_KEY` de 32 bytes em base64 nos dois serviços. Tokens são criptografados com AES-256-GCM e nunca retornam no cadastro ou na listagem de instâncias.
4. Na API, configurar `META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN`. Ambos aceitam a variante `_FILE` utilizada pelo carregador de segredos. O segredo pertence ao aplicativo Meta do PACEC; cada organização tem seu próprio token, WABA ID, Phone Number ID e versão da Graph API.
5. Em **Configurações → Conectar WhatsApp**, selecionar `UAZAPI` ou `API oficial da Meta`. Para Meta, o identificador externo é o **Phone Number ID**, não o número de telefone nem o WABA ID. Informar uma versão Graph suportada pelo aplicativo (formato `vXX.0`). Não existe token Meta global usado como fallback entre clientes.
6. Configurar no aplicativo Meta o callback público HTTPS `https://SEU_HOST/api/webhooks/whatsapp/meta`, o token de verificação e a assinatura do campo `messages`. A rota interna, usada somente ao chamar a API diretamente, é `/webhooks/whatsapp/meta`. Inscrever o aplicativo na WABA.

Clientes UAZAPI continuam usando `UAZAPI_BASE_URL`. O token de acesso é criptografado por instância e o segredo informado no painel é armazenado somente como hash. A URL de callback usa esse segredo específico: `https://SEU_HOST/api/webhooks/whatsapp/uazapi/<externalInstanceId>/<segredo-da-instancia>`. Somente a instância legada identificada por `UAZAPI_INSTANCE_ID`, quando ainda não possui hash, aceita `UAZAPI_WEBHOOK_SECRET` como fallback de transição; salvar novamente a conexão ativa o isolamento por cliente. Para atualizar credenciais, salvar novamente a mesma combinação de provedor e identificador externo. Uma instância nova não move conversas antigas automaticamente; elas continuam vinculadas ao provedor original.

O segredo UAZAPI deve conter de 16 a 512 caracteres: letras, números, hífen ou sublinhado. Para gerar um segredo aleatório, execute `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` e configure o mesmo valor no cadastro e na URL de callback.

As variáveis específicas de Meta e UAZAPI são opcionais nos arquivos Compose. Configure somente as do provedor em uso. `ENCRYPTION_KEY` continua obrigatória em `per_client`; UAZAPI também precisa de `UAZAPI_BASE_URL`, enquanto Meta precisa de `META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN` para receber webhooks.

## Política de envio Meta

Todas as mensagens passam pela outbox, inclusive as escritas por atendentes:

| Condição                                                                  | Resultado                                       |
| ------------------------------------------------------------------------- | ----------------------------------------------- |
| Opt-out                                                                   | Bloqueia o envio, inclusive templates           |
| Sem consentimento ativo                                                   | Não envia; solicita atendimento humano          |
| Automação pausada para humano                                             | Não envia mensagens automáticas já enfileiradas |
| Última mensagem recebida há menos de 24h                                  | Permite texto livre e opções interativas        |
| 24h ou mais, sem template explicitamente associado                        | Não envia; cria pendência humana                |
| Template específico aprovado, idioma correto e consentimento da categoria | Envia template                                  |
| Template ausente, pausado, rejeitado ou categoria sem consentimento       | Não envia; cria pendência humana                |

A janela usa `Message.providerTimestamp`, proveniente do webhook, nunca a data em que o webhook foi processado. Enviar um template não reabre a janela. Na ausência de uma data confiável, exige template. A aprovação é consultada diretamente na WABA antes de cada envio; não se confia em aprovação declarada pelo painel nem em cache antigo.

A pendência é representada por `Conversation.automationState=WAITING_HUMAN`, `humanRequestedAt`, `humanRequestReason` e uma notificação para os atendentes. A mensagem original permanece rastreável com o código de bloqueio na outbox. Assumir a conversa não dispensa as regras de janela/consentimento; o atendente pode enviar um template aprovado ou aguardar uma nova mensagem do contato.

Templates `MARKETING` e `AUTHENTICATION` exigem consentimento explícito da respectiva categoria. O consentimento de atendimento iniciado pelo usuário não autoriza marketing. As rotas de consentimento existentes continuam registrando concessão/revogação e evidência.

## Templates no painel e nas automações

Na conversa Meta, **Enviar template aprovado** consulta o catálogo e permite enviar templates de texto, incluindo parâmetros de texto no corpo/cabeçalho. Templates com mídia ou botões podem ser enviados pela API com os componentes oficiais; o painel sinaliza essa limitação e não envia componentes incompletos silenciosamente.

O endpoint manual existente aceita:

```json
{
  "clientMessageId": "UUID_DA_REQUISICAO",
  "template": {
    "name": "retomar_atendimento",
    "language": "pt_BR",
    "components": [
      { "type": "body", "parameters": [{ "type": "text", "text": "Maria" }] }
    ]
  }
}
```

Enviar para `POST /conversations/:id/messages`. A autorização continua sendo `conversations:write`. `GET /whatsapp-instances/:id/templates` consulta status, categoria, idioma e componentes da WABA da organização autenticada. `POST /whatsapp-instances` exige `settings:manage` e aceita `provider: UAZAPI | META_CLOUD`.

Para follow-ups, associar ao template interno `metaTemplateName`, `metaTemplateLanguage` e, opcionalmente, `metaTemplateComponents` pelo endpoint `POST /message-templates`. O formulário de configurações permite associar templates sem parâmetros. O worker usa essa associação **somente quando a janela fechou**. Os componentes associados são estáticos; não há interpolação implícita de dados do lead. Sem associação, abre pendência humana em vez de escolher um template arbitrário. Outras automações seguem a mesma regra segura e podem fornecer `fallbackTemplate` no payload `WHATSAPP_SEND` quando tiverem uma associação explícita.

Os textos internos existentes em `MessageTemplate` não são templates aprovados da Meta. Criar um template local não o submete nem o aprova na Meta. O cadastro e a aprovação acontecem no WhatsApp Manager; o PACEC consulta o catálogo autorizado.

## Webhooks, mídia e recuperação

- GET valida `hub.verify_token` e devolve `hub.challenge`. POST valida `X-Hub-Signature-256` com HMAC-SHA256 sobre os bytes originais. Sem assinatura válida, nenhum evento é persistido.
- Todos os elementos de `entry`, `changes`, `messages` e `statuses` são normalizados. O telefone configurado determina a organização; não se aceita organização vinda do payload.
- A fila persistente existente deduplica por provedor + ID estável de evento. `sent`, `delivered`, `read` e `failed` possuem identidades distintas para o mesmo `wamid`. Atualizações atrasadas não fazem `READ` regredir para `SENT`.
- Botões interativos, listas e respostas rápidas de templates preservam o ID da seleção. O `wamid` fica em `Message.providerMessageId`. `biz_opaque_callback_data` permite correlacionar status que chegam antes da resposta de envio.
- Mídia é resolvida pelo media ID, baixada com Bearer token, limitada em tamanho, verificada pelo scanner existente e armazenada no storage do PACEC. A URL temporária não é persistida como endereço definitivo. Uma URL expirada é resolvida novamente. Falhas de download são retomadas pela fila de webhooks sem repetir consentimento, bot ou criação de mensagem.
- Erros de limite/transientes retornam à outbox com backoff e `Retry-After`, respeitando `maxAttempts`. O adaptador não possui outro laço de reenvio de mensagens.
- Antes do POST, um marcador persistente `providerSendStartedAt` impede reenvio cego após crash/timeout. Uma rejeição explícita libera o marcador; resultado incerto gera `META_DELIVERY_UNCERTAIN` e pendência humana. O client message ID é correlação, não uma promessa de idempotência oferecida pela Meta. Não limpar esse marcador sem conciliar a entrega.

## Validação

```sh
bun test packages/whatsapp/src/meta-cloud.provider.test.ts packages/contracts/src/whatsapp-safety.test.ts
cd apps/api
bun test src/whatsapp/meta-webhook.controller.test.ts src/whatsapp/uazapi.provider.test.ts src/whatsapp/mock.provider.test.ts
```

Com PostgreSQL de teste disponível e `TEST_DATABASE_URL` separado:

```sh
bun run db:test:deploy
cd apps/worker
bun test src/meta-delivery.integration.test.ts
```

Os testes com banco cobrem janela real versus ingestão atrasada, templates aprovados/pausados, consentimento por categoria, opt-out, transferência humana, isolamento por cliente e proteção contra reenvio incerto. Homologar também com um número de teste da Meta antes de ativar clientes reais.

Referências oficiais: [Cloud API e configuração](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api), [download autenticado e expiração de mídia](https://www.postman.com/meta/whatsapp-business-platform/request/zsq66eh/download-media), [exemplos Meta de assinatura de webhook](https://github.com/fbsamples/whatsapp-api-examples/tree/main/signature-validation-with-webhooks-payloads).
