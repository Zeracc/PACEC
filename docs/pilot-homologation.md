# Homologação do cliente piloto

## Preparação controlada

O provisionamento é idempotente e bloqueado por padrão. Após aprovação para
usar as credenciais reais, preencha as variáveis `PILOT_*`, defina
`ALLOW_PILOT_CONFIGURATION=true` e execute:

```bash
bun run pilot:configure
```

O comando cria a organização, proprietário, serviço de abertura de empresa,
funil, templates, sequência e registro criptografado da instância. Ele não
configura webhook, conecta o número nem envia mensagens; essas ações externas
exigem autorização separada.

Antes do teste, confirme:

- ambiente de homologação e banco exclusivos;
- número Uazapi exclusivo de homologação;
- bucket R2 exclusivo;
- templates revisados pelo escritório;
- horários e fuso horário revisados;
- backup recente e readiness verde;
- participante de teste com consentimento para receber mensagens.

## Roteiro

Registre data, responsável, `x-request-id`, resultado e evidência em cada item.

|   # | Cenário                             | Resultado esperado                                 | Status   |
| --: | ----------------------------------- | -------------------------------------------------- | -------- |
|   1 | Novo contato inicia conversa        | Webhook aceito e contato criado uma vez            | Pendente |
|   2 | Sistema apresenta serviços          | Apenas serviços ativos são exibidos                | Pendente |
|   3 | Contato escolhe abertura de empresa | Lead único é associado à conversa                  | Pendente |
|   4 | Sistema coleta os dados             | Uma pergunta por etapa e validações ativas         | Pendente |
|   5 | Lead é criado                       | Origem WhatsApp e evento `LeadCreated` registrados | Pendente |
|   6 | Lead aparece no painel              | Tabela e Kanban refletem a etapa inicial           | Pendente |
|   7 | Automação transfere para humano     | Motivo `LEAD_QUALIFIED` registrado                 | Pendente |
|   8 | Atendente assume                    | Automação e jobs anteriores são suspensos          | Pendente |
|   9 | Atendente envia mensagem            | Mensagem, outbox e status Uazapi são rastreáveis   | Pendente |
|  10 | Lead muda de etapa                  | Histórico, auditoria e evento são registrados      | Pendente |
|  11 | Follow-up é agendado                | Data e próxima ação ficam visíveis                 | Pendente |
|  12 | Contato responde                    | Mensagem inbound aparece sem duplicidade           | Pendente |
|  13 | Follow-up é cancelado               | Nenhum envio posterior ocorre                      | Pendente |
|  14 | Lead é marcado como ganho           | Data de conversão e cancelamentos são gravados     | Pendente |
|  15 | Indicadores são atualizados         | Resumo, funil e tempos refletem o cenário          | Pendente |

Falhas devem ser classificadas como bloqueante, alta, média ou baixa. O piloto
só pode ser considerado homologado quando não houver falha bloqueante/alta,
os 15 itens tiverem evidência e o escritório confirmar por escrito que o fluxo
é utilizável.
