# Integração Uazapi

O PACEC usa a Uazapi exclusivamente através de `UazapiWhatsAppProvider`. Casos de uso dependem apenas do contrato `WhatsAppProvider`, portanto nenhum tipo ou URL da Uazapi deve vazar para os módulos de conversas, leads ou worker.

## Configuração

No `.env`, selecione `uazapi` para a API e informe:

```dotenv
WHATSAPP_PROVIDER=uazapi
UAZAPI_BASE_URL=https://sua-instancia.uazapi.com
UAZAPI_TOKEN=token-da-instancia
UAZAPI_INSTANCE_ID=id-externo-da-instancia
UAZAPI_WEBHOOK_SECRET=segredo_aleatorio_url-safe_com_pelo_menos_16_caracteres
# Deixe vazio enquanto a Uazapi não oferecer assinatura HMAC no painel.
UAZAPI_WEBHOOK_HMAC_SECRET=
UAZAPI_TIMEOUT_MS=10000
UAZAPI_MAX_RETRIES=2
```

`UAZAPI_TOKEN` é enviado somente pelo backend no cabeçalho `token`; jamais deve
ser configurado como `NEXT_PUBLIC_*`, incluído em logs ou enviado ao navegador.
A API exige as quatro variáveis da Uazapi. Quando
`PILOT_WORKER_WHATSAPP_PROVIDER=uazapi`, o worker também recebe
`UAZAPI_BASE_URL`, a credencial global de fallback e a mesma `ENCRYPTION_KEY`
usada para descriptografar o token persistido. Para testar somente recebimento
de webhook, mantenha o worker em `mock`.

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
persistente também precisa ser rotacionado. No piloto, use o fluxo com backup e
container correto:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\rotate-pilot-uazapi.ps1
```

O comando desativa a instância anterior, ativa a atual e atualiza seu token
criptografado sem reconfigurar os demais dados do escritório.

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

A Uazapi configura a URL do webhook, mas não define uma assinatura de entrega
nesse contrato. Por isso, `UAZAPI_WEBHOOK_SECRET` é um segredo URL-safe do
PACEC para proteger a rota receptora.

A rota depende do ponto de entrada:

- URL pública ou Nginx: `POST /api/webhooks/whatsapp/uazapi/<externalInstanceId>/<UAZAPI_WEBHOOK_SECRET>`;
- API chamada diretamente na rede Docker: `POST /webhooks/whatsapp/uazapi/<externalInstanceId>/<UAZAPI_WEBHOOK_SECRET>`.

O Nginx remove o prefixo `/api` ao encaminhar a requisição. A rota valida e
normaliza a entrega, registra-a de forma idempotente e responde `202` sem
aguardar o processamento posterior.

Como o segredo integra a URL, configure o proxy reverso e a plataforma de observabilidade para não registrar esse caminho completo.

`UAZAPI_WEBHOOK_HMAC_SECRET` é opcional e não substitui o segredo da URL. Ele
só pode ser preenchido quando o servidor Uazapi estiver configurado para
calcular HMAC-SHA256 sobre o corpo bruto e enviar o resultado em
`x-uazapi-signature`. A interface e o contrato público atuais não oferecem esse
campo. Se a variável for preenchida sem suporte do servidor, todas as entregas
serão rejeitadas com `401`; por isso ela deve permanecer vazia no ambiente
atual.

Na configuração de webhook da Uazapi, use uma requisição autenticada com o token da instância, equivalente a:

```json
{
  "enabled": true,
  "url": "https://hooks.seu-dominio.com/api/webhooks/whatsapp/uazapi/<externalInstanceId>/<UAZAPI_WEBHOOK_SECRET>",
  "events": ["messages", "messages_update", "connection"],
  "excludeMessages": ["wasSentByApi"],
  "addUrlEvents": false,
  "addUrlTypesMessages": false
}
```

Sem domínio, `start-pilot-quick-tunnel.ps1` cria a URL aleatória, espera sua
publicação nos DNS autoritativos, configura essa rota por `POST /webhook` e a
relê por `GET /webhook`; não copie manualmente uma URL antiga do log. Com
domínio, o hostname `hooks` deve ser uma Published application apontada para a
entrada webhook-only (`PILOT_WEBHOOK_HTTP_PORT`, padrão `8081`). Ele não deve
apontar para o painel em `8080` nem usar Cloudflare Access. Consulte o
[runbook operacional](operations-runbook.md) para a sequência e os testes
negativos obrigatórios.

## Consentimento, janela de 24 horas e proteção de qualidade

A Uazapi é um provider não oficial. Os controles abaixo reduzem exposição e
impedem envios incompatíveis com a política configurada no PACEC, mas não
eliminam o risco externo de restrição da conta.

Antes de chamar a Uazapi, o worker valida novamente todas estas condições:

1. existe um consentimento `GRANTED` mais recente que qualquer revogação;
2. o contato não está em opt-out;
3. a conversa recebeu uma mensagem nas últimas 24 horas, medidas pelo horário
   de gravação no servidor;
4. o circuit breaker da instância permite o envio.

O primeiro contato iniciado pelo próprio usuário registra um opt-in de
`SERVICE`, com o identificador da mensagem como evidência. Depois de um
opt-out, uma mensagem comum não reativa o contato: ele deve enviar `INICIAR`
ou um administrador deve registrar fonte, evidência e categorias em
`POST /contacts/:id/whatsapp-opt-in`. O histórico em `WhatsAppConsent` é
imutável e também é incluído na exportação do contato.

O opt-in administrativo não abre a janela de atendimento. Sem uma mensagem
recebida nas últimas 24 horas, o envio termina localmente com
`WHATSAPP_SERVICE_WINDOW_EXPIRED` e a Uazapi não é chamada. A única exceção de
consentimento é a confirmação imediata do próprio opt-out; ela continua
dependendo da janela e do circuit breaker.

Como a Uazapi não fornece a classificação oficial de qualidade da Meta, o
circuit breaker usa sinais locais conservadores em uma janela móvel de 24
horas:

- 5 falhas consecutivas de entrega;
- pelo menos 20 mensagens e taxa de falha igual ou superior a 20%;
- pelo menos 20 destinatários e taxa de opt-out igual ou superior a 10%.

Falhas de autenticação, decriptação ou ausência de credencial abrem o circuito
imediatamente, pois repetir esses envios não pode produzir uma entrega válida.

Quando qualquer limite é atingido, a instância passa para `OPEN`, o worker não
chama a Uazapi e administradores recebem uma notificação. Após 60 minutos, uma
única mensagem elegível atua como sonda em `HALF_OPEN`: sucesso fecha e reinicia
a janela do circuito; falha abre novamente. Um administrador pode consultar
`GET /whatsapp-instances`, inspecionar
`GET /whatsapp-instances/:id/quality` e, somente depois de investigar a causa,
registrar um reset auditável em
`POST /whatsapp-instances/:id/circuit/reset` com `{ "reason": "..." }`.

Os mesmos indicadores e o reset ficam visíveis em **Configurações > Segurança
do WhatsApp**.

## Falhas e tentativas

Cada chamada possui timeout. O adapter normaliza erros de autenticação,
validação, limite e indisponibilidade. Apenas timeout, falha de rede, `408`,
`429` e `5xx` são recuperáveis; erros `4xx` de credencial ou validação não são
repetidos. O cliente HTTP possui retry curto e propaga uma chave de idempotência
quando o chamador fornece `clientMessageId`. A outbox mantém seu próprio limite
persistente, backoff e dead letter; reiniciar API ou worker não perde a intenção
de envio.
