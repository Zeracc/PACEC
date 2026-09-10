# Separação de PACEC Contábil e Jurídico

## Decisão aceita

Um monorepositório com produtos e implantações independentes. Não haverá seleção
de produto por organização nem troca de produto pelo painel. Cada implantação tem
banco, credenciais, WhatsApp e domínio próprios.

As aplicações atuais apps/api, apps/web e apps/worker continuam contábeis.
As futuras apps/juridico-api, apps/juridico-web e apps/juridico-worker terão
composição própria. Só compartilham código através de packages/@pacec.
Não devem importar arquivos internos das aplicações contábeis.

## Entrega desta alteração

O pacote @pacec/judicial contém contratos de consulta, verificação de vínculo
aprovado por funcionário do escritório e comparação de snapshots completos.
É uma fundação testável; ainda não é uma aplicação jurídica operacional.
Não adiciona rotas, não executa navegador, não envia mensagens e não migra bancos.
Dados pessoais e resultados do teste particular no TJMG não são versionados.

## Próximas entregas

1. Extrair autenticação e infraestrutura de entrada/saída reutilizáveis em pacotes,
   com testes de regressão contábeis; criar as três entradas jurídicas independentes.
2. Criar persistência jurídica própria: processos, contatos verificados, concessões
   revogáveis de acesso, solicitações, snapshots, documentos e entregas.
3. Portar o coletor TJMG validado para JudicialCollector, sem Playwright Test.
   Guardar resultados no PostgreSQL e documentos no armazenamento do produto.
4. Implementar fila PostgreSQL exclusiva de consultas, com claim, lease renovável,
   timeout, limite de concorrência, retries e encerramento gracioso do navegador.
5. Integrar resumo fundamentado nos documentos e resposta via outbox existente.

## Regras de autorização e entrega

CPF e número CNJ são identificadores de pesquisa, nunca provas de identidade.
A instância WhatsApp identifica o escritório; contato e conversa são resolvidos
na persistência. O funcionário valida o contato e aprova acesso por processo.
A API não aceita uma concessão de acesso fornecida pelo cliente.
Revalidar concessão na solicitação, execução e imediatamente antes do envio.
Pausa humana, opt-out e revogação impedem respostas automáticas conforme sua
política; preservar o resultado coletado sem entregá-lo a contato não autorizado.

A entrada transacional registra a tarefa e encerra rapidamente. Nunca manter
transação/bloqueio de conversa durante navegação no tribunal.
Mensagens repetidas usam chave de idempotência por organização e mensagem.
Separar último snapshot coletado de última atualização entregue por contato.
Falha de consulta não significa ausência de novidades.
Uma consulta inicial cria referência, não notifica todo o passado como novidade.
Ausência de um movimento na fonte não comprova exclusão jurídica.

## Isolamento do worker

OutboxProcessor processa itens sequencialmente. O navegador deve usar processador
e fila independentes para não bloquear WhatsApp/OCR. DOMAIN_EVENT atualmente
apenas valida, registra e conclui: não é um barramento com consumidores.
Não introduzir microsserviço nem Redis apenas para esta primeira integração.

## Validação

Executar bun run --filter @pacec/judicial test e bun run check.
Homologar integração com fixtures sintéticas e mocks antes de usar fontes reais.
Validar acesso cruzado, revogação durante execução, repetição de webhook,
documento alterado, falha parcial, retry e falha de envio.
