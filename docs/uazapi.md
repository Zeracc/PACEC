# Integração Uazapi

O PACEC usa a Uazapi exclusivamente através de `UazapiWhatsAppProvider`. Casos de uso dependem apenas do contrato `WhatsAppProvider`, portanto nenhum tipo ou URL da Uazapi deve vazar para os módulos de conversas, leads ou worker.

## Configuração

No `.env`, altere `WHATSAPP_PROVIDER` para `uazapi` e informe as variáveis abaixo apenas no ambiente da API:

```dotenv
WHATSAPP_PROVIDER=uazapi
UAZAPI_BASE_URL=https://sua-instancia.uazapi.com
UAZAPI_TOKEN=token-da-instancia
UAZAPI_INSTANCE_ID=id-externo-da-instancia
UAZAPI_WEBHOOK_SECRET=segredo_aleatorio_url-safe_com_pelo_menos_16_caracteres
UAZAPI_TIMEOUT_MS=10000
UAZAPI_MAX_RETRIES=2
```

`UAZAPI_TOKEN` é enviado somente pelo backend no cabeçalho `token`; jamais deve ser configurado como `NEXT_PUBLIC_*`, incluído em logs ou enviado ao navegador. A configuração é validada na inicialização: as quatro variáveis da Uazapi são obrigatórias quando o provider é selecionado.

## Instância e mensagens

A instância deve ser salva para a organização em `WhatsAppInstance`, com `provider: UAZAPI` e o identificador da Uazapi em `externalInstanceId`. A restrição composta por organização, provider e identificador externo impede duplicidade. Use `repositories.whatsappInstances.upsert` e mantenha qualquer token persistido criptografado antes da gravação.

Para texto, o adapter usa `POST /send/text` com `number` e `text`, conforme a documentação da Uazapi. O identificador retornado (`messageid` ou `id`) é normalizado como `providerMessageId` e poderá ser persistido no modelo `Message` pelo fluxo de saída.

Para seleção clicável, o adapter usa `POST /send/menu`. Até três opções são
enviadas como `button`; acima disso, como `list`. Cada opção usa um identificador
estável (`service:<uuid>` ou `appointment:<timestamp>`), normalizado no webhook
pelo campo `buttonOrListid`. O domínio também aceita a resposta digitada como
fallback.

O worker localiza `WhatsAppInstance` pela organização e identificador externo.
O token criptografado dessa instância tem prioridade; `UAZAPI_TOKEN` global é
somente fallback de transição. O worker precisa receber a mesma
`ENCRYPTION_KEY` usada no provisionamento da instância.

Quando uma instância temporária expirar, não altere somente o `.env`: o registro
persistente também precisa ser rotacionado. No piloto, use
`bun run pilot:rotate-uazapi` pelo container da API. O comando desativa a
instância anterior, ativa a atual e atualiza seu token criptografado sem
reconfigurar os demais dados do escritório.

## Mídias e anexos

O adapter obtém anexos por `POST /message/download`. A API valida o MIME e o
tamanho antes de disponibilizar o arquivo. Quando `STORAGE_PROVIDER=r2`, o
conteúdo é gravado com hash SHA-256 em uma chave segregada por organização e
somente pode ser acessado por uma URL assinada com expiração curta.

O token da Uazapi e as credenciais R2 permanecem exclusivamente no backend.
Consulte a referência corrente dos endpoints na
[documentação oficial da Uazapi](https://docs.uazapi.com/).

## Webhook

Configure na Uazapi os eventos `messages`, `messages_update` e `connection`, sem anexar o nome do evento à URL (`addUrlEvents: false`). O adapter normaliza mensagens recebidas, enviadas, entregues, lidas e falhas, além de atualizações de conexão. Eventos ainda não reconhecidos são registrados para diagnóstico.

A Uazapi configura a URL do webhook, mas não define uma assinatura de entrega nesse contrato. Por isso, `UAZAPI_WEBHOOK_SECRET` é um segredo URL-safe do PACEC para proteger a rota receptora. Para cada instância registrada, configure a Uazapi para chamar `POST /webhooks/whatsapp/uazapi/<externalInstanceId>/<UAZAPI_WEBHOOK_SECRET>`. A rota valida e normaliza a entrega, registra-a de forma idempotente e responde `202` sem aguardar o processamento posterior.

Como o segredo integra a URL, configure o proxy reverso e a plataforma de observabilidade para não registrar esse caminho completo.

Na configuração de webhook da Uazapi, use uma requisição autenticada com o token da instância, equivalente a:

```json
{
  "enabled": true,
  "url": "https://api.seu-dominio.com/webhooks/whatsapp/uazapi/<externalInstanceId>/<UAZAPI_WEBHOOK_SECRET>",
  "events": ["messages", "messages_update", "connection"],
  "excludeMessages": ["fromMeYes"],
  "addUrlEvents": false,
  "addUrlTypesMessages": false,
  "action": "add"
}
```

## Falhas e tentativas

Cada chamada possui timeout. O adapter normaliza erros de autenticação,
validação, limite e indisponibilidade. Apenas timeout, falha de rede, `408`,
`429` e `5xx` são recuperáveis; erros `4xx` de credencial ou validação não são
repetidos. O cliente HTTP possui retry curto e propaga uma chave de idempotência
quando o chamador fornece `clientMessageId`. A outbox mantém seu próprio limite
persistente, backoff e dead letter; reiniciar API ou worker não perde a intenção
de envio.
