# Briefing da área institucional

## Objetivo

Evoluir a área pública do projeto sem alterar ou quebrar as funcionalidades
existentes do PACEC. A empresa deve ser posicionada como uma software house
B2B/enterprise que digitaliza e escala operações empresariais. O PACEC será o
primeiro produto vertical dentro de um hub de soluções mantido pela empresa.

## Princípios de implementação

- Preservar arquitetura, rotas, componentes, design system e dependências do
  monorepo existente.
- Implementar de forma incremental, sem recriar o projeto.
- Isolar visualmente a área institucional da aplicação autenticada.
- Usar TypeScript, componentes reutilizáveis e dados centralizados em arquivos
  de configuração.
- Manter acessibilidade, navegação por teclado, responsividade e bom contraste.
- Não adicionar dependências sem necessidade.
- Executar lint, typecheck e build ao concluir a implementação.

## Posicionamento e frentes

- PACEC: organização da operação comercial de escritórios contábeis.
- Automações de atendimento e vendas.
- Integrações entre sistemas e APIs.
- Sistemas internos e painéis operacionais.
- Agentes de IA e automação inteligente.

Agentes de IA não devem ser vendidos como "IA treinada" ou "modelo próprio" de
forma genérica. A comunicação deve explicar que são agentes conectados ao
contexto, documentos, regras e sistemas da empresa, com permissões, logs,
validações, limites e supervisão humana para ações sensíveis.

## Rotas públicas

- `/`: página institucional principal.
- `/solucoes`: hub de produtos, serviços e capacidades.
- `/solucoes/pacec`: página dedicada ao PACEC.
- `/solucoes/agentes-ia`: página dedicada aos agentes de IA.

Rotas e componentes existentes devem ser evoluídos, nunca duplicados.

## Direção visual

Visual premium, técnico e enterprise, com fundo grafite, preto azulado ou azul
petróleo; superfícies discretas; bordas sutis; alto contraste; destaque em azul
elétrico, ciano ou verde tecnológico; tipografia limpa. Evitar estética de
agência genérica, emojis, gradientes pesados, excesso de glassmorphism e
promessas vagas. Mockups devem ser feitos em HTML/CSS e identificados como
demonstrativos.

## Home

1. Header fixo com logo textual provisório/configurável, links para Soluções,
   PACEC, Agentes de IA, Como trabalhamos e Contato, além do CTA "Falar sobre
   meu projeto".
2. Hero com o título "Tecnologia que transforma operações em processos
   escaláveis." e o subtítulo fornecido no briefing, CTAs para `/solucoes` e
   `/solucoes/pacec`, além de mockup operacional em HTML/CSS.
3. Faixa de posicionamento sobre automação comercial, integrações, sistemas
   internos e inteligência aplicada.
4. Cards reutilizáveis para as cinco frentes de atuação.
5. Destaque do PACEC com captação, qualificação, agenda, documentos, follow-up e
   visão do funil.
6. Destaque de agentes de IA com o fluxo Cliente -> Agente -> Sistemas/Dados ->
   Ação registrada -> Time humano quando necessário.
7. Processo de trabalho: Diagnóstico -> Desenho da solução -> Desenvolvimento
   -> Implantação e evolução.
8. Diferenciais concretos de negócio, integração, arquitetura, IA controlada e
   acompanhamento.
9. CTA final: "Seu processo já funciona. Agora ele precisa escalar."
10. Footer com marca, navegação e contatos configuráveis.

## Hub `/solucoes`

Exibir o PACEC como produto em destaque e as demais frentes como serviços ou
capacidades. Cada item deve ter descrição objetiva, público/problema atendido e
CTA. Os dados devem ficar centralizados para facilitar a inclusão de futuros
produtos.

## PACEC `/solucoes/pacec`

Página focada em escritórios contábeis, com o fluxo Lead -> Qualificação ->
Agendamento -> Documentos -> Conversão, mockups de painel e conversa de
WhatsApp em HTML/CSS e CTA para demonstração. Não prometer abertura de empresa
totalmente automatizada; apresentar o PACEC como organização e automação da
operação comercial.

## Agentes de IA `/solucoes/agentes-ia`

Hero com "Agentes de IA conectados à operação da sua empresa.". Explicar a
combinação de IA, regras, documentos e integrações e cobrir:

1. O que um agente pode fazer.
2. Como se conecta aos sistemas existentes.
3. Permissões, logs, validações e encaminhamento humano.
4. Casos de uso em atendimento, qualificação, documentos, CRM, agenda e
   processos internos.
5. CTA para diagnóstico do processo.

Nenhuma ação crítica deve ser apresentada como decisão autônoma sem regras,
limites e revisão humana.

## Componentes previstos

`Header`, `Footer`, `Hero`, `SolutionCard`, `ProductShowcase`,
`ProcessTimeline`, `CTASection` e mockups reutilizáveis. Copy, links de contato,
marca provisória e catálogo de soluções devem ser centralizados em arquivos de
configuração.

## Estado da análise em 5 de agosto de 2026

A aplicação web é Next.js com App Router dentro do monorepo Bun/Turborepo. A
rota `/` redireciona atualmente para `/dashboard`; a área autenticada está em
um route group próprio. O design operacional existente usa CSS global, sem uma
biblioteca de ícones instalada. A futura implementação institucional deve usar
classes/estilos isolados para não alterar a interface autenticada. Nenhuma
alteração da área institucional foi aplicada antes deste registro.
