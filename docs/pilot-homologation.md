# Homologação do cliente piloto

## Preparação controlada

Este documento define os cenários de aceite. A sequência executável de Docker,
migração, backup e Tunnel está exclusivamente no
[runbook operacional](operations-runbook.md).

O provisionamento é idempotente e bloqueado por padrão. Após aprovação para
usar as credenciais reais, preencha as variáveis `PILOT_*`, defina
`ALLOW_PILOT_CONFIGURATION=true` e faça a primeira subida pelo projeto Compose
isolado:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1 -Initialize
```

O comando cria a organização, proprietário, serviço de abertura de empresa,
funil, templates, sequência e registro criptografado da instância. Ele não
configura webhook, conecta o número nem envia mensagens; essas ações externas
exigem autorização separada.

Não execute `bun run pilot:configure` diretamente no host, pois o
`DATABASE_URL` local pode apontar para o banco de desenvolvimento. Depois do
sucesso, retorne `ALLOW_PILOT_CONFIGURATION=false`, remova do `.env` a senha
inicial e `PILOT_UAZAPI_TOKEN` e não volte a usar `-Initialize` na rotina.

Sem domínio, inicie os testes públicos com
`start-pilot-quick-tunnel.ps1`. Com domínio ativo na Cloudflare, use o Tunnel
nomeado webhook-only descrito no runbook. Um token sem domínio e Published
application não gera URL fixa.

Antes do teste, confirme:

- ambiente de homologação e banco exclusivos;
- número Uazapi exclusivo de homologação;
- bucket R2 exclusivo;
- templates revisados pelo escritório;
- horários e fuso horário revisados;
- backup `backups/pacec-pilot-*.dump` validado pelo script e copiado para local
  criptografado fora do computador quando houver dados reais;
- readiness local verde e, no Quick Tunnel, `/api/ready` público validado;
- no Tunnel nomeado, painel e login retornando `404` no hostname `hooks`;
- participante de teste com consentimento para receber mensagens.

## Roteiro

Registre data, responsável, `x-request-id`, resultado e evidência em cada item.

|   # | Cenário                             | Resultado esperado                                 | Status   |
| --: | ----------------------------------- | -------------------------------------------------- | -------- |
|   1 | Novo contato inicia conversa        | Webhook aceito e contato criado uma vez            | Pendente |
|   2 | Sistema apresenta serviços          | Botões/lista mostram apenas serviços ativos        | Pendente |
|   3 | Contato escolhe abertura de empresa | Lead único é associado à conversa                  | Pendente |
|   4 | Sistema coleta os dados             | Uma pergunta por etapa e validações ativas         | Pendente |
|   5 | Lead é criado                       | Origem WhatsApp e evento `LeadCreated` registrados | Pendente |
|   6 | Lead aparece no painel              | Tabela e Kanban refletem a etapa inicial           | Pendente |
|   7 | Sistema oferece horários            | Lista respeita expediente, fuso e antecedência     | Pendente |
|   8 | Contato agenda a reunião            | Reserva única, confirmação e lembretes são criados | Pendente |
|   9 | Reunião aparece no painel           | Agenda e detalhe do lead mostram o mesmo registro  | Pendente |
|  10 | Equipe conclui/cancela reunião      | Histórico, auditoria e jobs são atualizados        | Pendente |
|  11 | Serviço sem reunião transfere       | Motivo `LEAD_QUALIFIED` é registrado               | Pendente |
|  12 | Follow-up é automático              | Data e próxima ação ficam visíveis                 | Pendente |
|  13 | Worker envia follow-up              | `SENT` ocorre após aceite do provedor              | Pendente |
|  14 | Contato responde                    | Nutrição cancela, lembrete de reunião permanece    | Pendente |
|  15 | Atendente envia mensagem            | Mensagem, outbox e status são rastreáveis          | Pendente |
|  16 | Lead muda de etapa                  | Histórico, auditoria e evento são registrados      | Pendente |
|  17 | Lead é marcado como ganho           | Conversão e cancelamentos são gravados             | Pendente |
|  18 | Indicadores são atualizados         | Filas, agenda, funil e falhas refletem o cenário   | Pendente |

Falhas devem ser classificadas como bloqueante, alta, média ou baixa. O piloto
só pode ser considerado homologado quando não houver falha bloqueante/alta,
os 18 itens tiverem evidência e o escritório confirmar por escrito que o fluxo
é utilizável.
