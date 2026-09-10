# Entrega 002 — consulta processual pelo WhatsApp jurídico

Status: implementação para homologação. Sem publicação em produção, sem alteração de webhook externo e sem envio real a clientes nesta entrega.

## Comportamento entregue

O cliente envia `CONSULTAR 0000000-00.0000.0.00.0000`. O número do WhatsApp deve corresponder exatamente ao telefone internacional cadastrado e previamente verificado pela equipe, com vínculo ativo naquele escritório. `CONSULTAR` sem número funciona quando há exatamente um vínculo ativo; se houver vários, solicita o número, sem listar processos. CPF e número CNJ isolados nunca concedem acesso.

A API persiste a identificação da mensagem, a consulta e a resposta pendente na mesma transação. O navegador roda no worker. Após a coleta completa, o worker de envio revalida telefone, opt-out e autorização, monta resumo factual e envia uma única tentativa pelo adaptador Uazapi existente. Recebimentos repetidos usam a chave escritório + instância + ID da mensagem.

O resumo informa referência inicial/novidades/ausência de novidades, até três movimentações e contagens de documentos novos ou alterados. Não interpreta o conteúdo da sentença, não calcula prazos e não envia os textos integrais dos documentos. Alterações de conteúdo documental são detectadas pelo comparador existente; síntese semântica do documento é evolução futura.

`SAIR`, `PARAR` e `CANCELAR MENSAGENS` registram opt-out e cancelam respostas pendentes. Não há reativação automática; a equipe precisa tratar o consentimento antes de reabilitar o contato. O painel atual não inclui ação de reativação. Há limite de cinco recebimentos não duplicados por minuto por telefone/escritório; comandos de saída continuam efetivos acima do limite. Mensagens de grupo, broadcast, LID, eventos de status e mensagens do próprio escritório não iniciam consultas.

## Acoplamento e revisão

- Apps compõem o fluxo; nenhuma importa outra app.
- `@pacec/judicial`: parser e resumo factual, sem dependência do provedor.
- `@pacec/judicial-store`: transações, inbox/outbox, autorização e estado do envio; recebe função de envio por injeção.
- `@pacec/judicial-whatsapp`: configuração exclusiva, normalização e coordenação do envio; reutiliza `@pacec/whatsapp` sem alterar seu adaptador.
- A fila contábil e seu motor de atendimento não participam deste fluxo.
- Corrigidos os manifests ausentes nos três Dockerfiles contábeis, encontrados ao revisar a entrega 001. A etapa de dependências foi reproduzida em diretório isolado com `bun install --frozen-lockfile --ignore-scripts` e passou. O ambiente não disponibiliza Docker: imagens completas ainda devem passar pelo CI.
- Revisados: atomicidade do recebimento, deduplicação, escopo do escritório, locks de autorização, opt-out, recuperação de processo interrompido e ausência de conteúdo pessoal nos logs de falha.

## Critérios de aceite

| ID  | Critério                                                                          | Evidência automatizada                        |
| --- | --------------------------------------------------------------------------------- | --------------------------------------------- |
| W01 | Segredo inválido ou instância divergente são rejeitados                           | webhook.test.ts e http.test.ts                |
| W02 | HMAC usa o corpo bruto; cabeçalho de suposta verificação não é confiado           | webhook.test.ts e http.test.ts                |
| W03 | Webhook legítimo não exige Origin; painel mantém sessão e proteção de origem      | http.test.ts                                  |
| W04 | Grupos, LID, broadcast e mensagens próprias não consultam                         | webhook.test.ts                               |
| W05 | Mensagem duplicada cria uma única consulta/resposta                               | store.test.ts                                 |
| W06 | Cliente sem vínculo não consulta nem recebe confirmação de existência do processo | store.test.ts                                 |
| W07 | Outro escritório/instância não lê ou despacha respostas alheias                   | store.test.ts                                 |
| W08 | Referência inicial e consulta sem mudanças são diferenciadas                      | store.test.ts e judicial/index.test.ts        |
| W09 | Revogar após coleta ou alterar telefone impede envio                              | store.test.ts                                 |
| W10 | Opt-out cancela pendências e prevalece sobre o limite de frequência               | store.test.ts                                 |
| W11 | Falha de coleta não é apresentada como ausência de novidades                      | store.test.ts                                 |
| W12 | Envio incerto ou processo interrompido não gera reenvio automático                | store.test.ts                                 |
| W13 | Documentos integrais não vazam para o resumo; mudanças/ausências são sinalizadas  | store.test.ts e messaging.test.ts             |
| W14 | Adaptador contábil continua passando seus testes existentes                       | apps/api/src/whatsapp/uazapi.provider.test.ts |
| W15 | Lint, tipagem e build de todos os pacotes                                         | bun run check                                 |

Resultados da execução: 22 testes de domínio, persistência, autenticação e worker; 1 teste HTTP com 8 verificações; 12 testes do adaptador Uazapi existente. Total: 35 testes aprovados, 126 assertions. A persistência foi testada em PGlite com as migrações-base e jurídicas reais. O provedor de envio e os resultados coletados foram simulados. O teste HTTP sobe a API real e não acessa tribunal, banco externo ou WhatsApp real.

## Configuração e implantação de homologação

1. Atualize o código e execute `bun install --frozen-lockfile`.
2. Pare API e worker jurídicos antes da migração. Preserve backup do banco jurídico.
3. Execute `bun run juridico:migrate`. A migração 002 cria `judicial.inbound` e `judicial.deliveries`, e permite solicitante de consulta sem usuário interno (`requested_by` nulo para cliente WhatsApp). O runner aplica os SQL idempotentes em ordem numa transação.
4. Configure as variáveis exclusivas em `.env.juridico`, conforme `examples/juridico/environment.example`. Use o UUID do escritório retornado pelo bootstrap ou `organizationId` de `/auth/me` para escritório já existente. Não rode bootstrap novamente apenas para descobrir o ID.
5. Ative `JURIDICO_ENABLE_WHATSAPP=true`. API e worker devem receber exatamente o mesmo escritório/instância/segredos. A URL Uazapi deve usar HTTPS. Se habilitar HMAC, o remetente deve assinar o corpo bruto em `x-hub-signature-256`; não basta preencher a variável no PACEC.
6. Configure no provedor jurídico a URL pública HTTPS `https://SEU_DOMINIO_API/webhooks/juridico/uazapi/INSTANCIA/SEGREDO`. A API escuta em loopback e requer proxy/túnel de homologação. Preserve esse caminho no proxy e não registre o segmento de segredo em access logs. Não substitua o webhook contábil.
7. Reinicie as apps jurídicas. A integração permanece desativada por padrão; configuração incompleta com a flag ativa impede inicialização.
8. Cadastre o contato no formato `+55...`, confirme identidade/telefone e aprove o vínculo no painel. Envie os comandos a partir desse número de teste.

## Operação, falhas e reversão

O painel mostra as últimas 100 respostas, também disponíveis em `GET /judicial/deliveries` com sessão. `ACCEPTED` significa que a Uazapi retornou um ID; não confirma entrega nem leitura. `UNKNOWN` exige conferir o WhatsApp/provedor antes de decidir manualmente sobre nova solicitação. Não há botão de reenvio nesta versão.

Cada tentativa tem timeout HTTP de 15 segundos e não usa retry do adaptador. `SENDING` persistido antes da tentativa impede reenvio após crash; após dois minutos fica `UNKNOWN`. Se o processo cair antes de chamar o provedor, pode haver mensagem não enviada marcada como incerta; é uma escolha explícita para evitar duplicatas.

A autorização é bloqueada em transação durante a tentativa de envio. Revogação que concluir antes desse bloqueio impede o envio; se o envio já tiver adquirido o bloqueio, a revogação aguarda a tentativa terminar (até o timeout HTTP, além da latência do banco). Não é possível recolher uma mensagem já aceita pelo provedor. Homologar essa concorrência em PostgreSQL nativo antes de produção.

Para desativar, configure `JURIDICO_ENABLE_WHATSAPP=false`, reinicie API e worker e desative a entrega do webhook no provedor. Preserve as tabelas; não faça DROP. Pode retornar ao código da entrega 001 mantendo a migração aditiva. Antes de reativar, confira/cancele pendências antigas: consultas e mensagens pendentes continuam persistidas. Nenhuma modificação é necessária no contábil.

## Pendências obrigatórias de homologação externa

- Payload real e assinatura da instância Uazapi contratada, incluindo formato de chat/telefone.
- Cliente aprovado → webhook → PJe real → resumo recebido no telefone de teste.
- Segunda consulta sem mudanças e consulta com mudança documental.
- CAPTCHA, indisponibilidade do tribunal e coleta real por número CNJ.
- Concorrência entre workers em PostgreSQL nativo e revogação durante envio.
- Infraestrutura HTTPS, retenção de dados, monitoramento e operação dos envios incertos.

`NODE_ENV=production` continua bloqueado nesta fase. O fluxo jurídico de consultas está desenvolvido; o atendimento geral, agenda, OCR e demais capacidades comuns ao contábil ainda exigem entregas próprias.

## Reproduzir verificações

```powershell
bun run test:juridico
bun run check
# Regressão do adaptador existente:
cd apps/api
bun test src/whatsapp/uazapi.provider.test.ts
cd ../..
```
