export type SolutionCategory = 'product' | 'capability';

export interface MarketingSolution {
  id: string;
  index: string;
  name: string;
  category: SolutionCategory;
  description: string;
  audience: string;
  problem: string;
  href: string;
  cta: string;
  featured?: boolean;
  flagship?: boolean;
}

export const companyConfig = {
  brandName: 'Software House',
  brandDescriptor: 'Tecnologia para operações',
  email: 'contato@seudominio.com.br',
  whatsappLabel: '(00) 00000-0000',
  whatsappHref: 'https://wa.me/5500000000000',
  projectHref:
    'https://wa.me/5500000000000?text=Ol%C3%A1%21%20Gostaria%20de%20agendar%20um%20diagn%C3%B3stico%20para%20a%20minha%20opera%C3%A7%C3%A3o.',
  navigation: [
    { label: 'Soluções', href: '/solucoes' },
    { label: 'Agentes de IA', href: '/solucoes/agentes-ia' },
    { label: 'Como trabalhamos', href: '/#como-trabalhamos' },
    { label: 'Contato', href: '/#contato' },
  ],
} as const;

export const solutions: readonly MarketingSolution[] = [
  {
    id: 'pacec',
    index: '02',
    name: 'PACEC',
    category: 'product',
    description:
      'Uma operação comercial organizada para escritórios contábeis, da entrada do interessado ao acompanhamento da conversão.',
    audience: 'Escritórios contábeis com atendimento e vendas em crescimento.',
    problem:
      'Leads, conversas, documentos e próximos passos espalhados entre canais.',
    href: '/solucoes/pacec',
    cta: 'Conhecer o produto',
    featured: true,
  },
  {
    id: 'automacao-comercial',
    index: '03',
    name: 'Automação de atendimento e vendas',
    category: 'capability',
    description:
      'Fluxos que organizam a entrada, a qualificação, o encaminhamento e o acompanhamento de oportunidades.',
    audience: 'Equipes comerciais e de atendimento com rotinas repetitivas.',
    problem:
      'Tempo consumido em triagem manual, repasses e follow-ups sem padrão.',
    href: '/#contato',
    cta: 'Conversar sobre o processo',
  },
  {
    id: 'integracoes',
    index: '04',
    name: 'Integração entre sistemas e APIs',
    category: 'capability',
    description:
      'Conexões rastreáveis entre plataformas para reduzir duplicidade, filas manuais e divergência de informação.',
    audience:
      'Operações que dependem de múltiplos sistemas para concluir tarefas.',
    problem:
      'Dados fragmentados e atualizações repetidas em ferramentas diferentes.',
    href: '/#contato',
    cta: 'Mapear uma integração',
  },
  {
    id: 'sistemas-internos',
    index: '05',
    name: 'Sistemas internos e painéis operacionais',
    category: 'capability',
    description:
      'Aplicações sob medida para centralizar regras, tarefas, indicadores e decisões da operação.',
    audience:
      'Empresas que cresceram além das planilhas e ferramentas genéricas.',
    problem: 'Processos críticos sem uma visão única, confiável e acionável.',
    href: '/#contato',
    cta: 'Avaliar um sistema interno',
  },
  {
    id: 'agentes-ia',
    index: '01',
    name: 'Agentes de IA e automação inteligente',
    category: 'capability',
    description:
      'Agentes conectados às regras, documentos e sistemas da empresa para atender, consultar informações, executar tarefas e encaminhar exceções.',
    audience:
      'Operações com alto volume de consultas, triagens e tarefas orientadas por regras.',
    problem:
      'Conhecimento disperso e atividades que exigem contexto antes de cada ação.',
    href: '/solucoes/agentes-ia',
    cta: 'Conhecer agentes de IA',
    flagship: true,
  },
] as const;

export const workProcess = [
  {
    title: 'Diagnóstico',
    description:
      'Entendemos o fluxo atual, as pessoas envolvidas, os sistemas, as exceções e os pontos de controle.',
  },
  {
    title: 'Desenho da solução',
    description:
      'Definimos escopo, integrações, regras, responsabilidades e uma sequência de entrega verificável.',
  },
  {
    title: 'Desenvolvimento',
    description:
      'Construímos em ciclos curtos, validando os fluxos prioritários com quem executa a operação.',
  },
  {
    title: 'Implantação e evolução',
    description:
      'Colocamos a solução em uso com acompanhamento, observabilidade e uma base preparada para evoluir.',
  },
] as const;

export const differentials = [
  'Visão de negócio antes do código',
  'Integrações robustas e rastreáveis',
  'Arquitetura preparada para evolução',
  'IA aplicada com regras, contexto e controle',
  'Acompanhamento após a implantação',
] as const;
