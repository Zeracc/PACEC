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

const whatsappHref = `https://wa.me/5531999455576?text=${encodeURIComponent('Olá, Nicolas! Gostaria de conversar sobre uma solução para minha empresa.')}`;

export const companyConfig = {
  whatsappHref,
  linkedinHref: 'https://www.linkedin.com/in/nicolascavalcante2011/',
  kyleLinkedinHref: 'https://www.linkedin.com/in/kyle1789/',
  kyleWhatsappHref: 'https://wa.me/553188437435',
  brandName: 'KAVERN',
  brandDescriptor: 'Tecnologia e Inovação',
  projectHref: whatsappHref,
  navigation: [
    { label: 'Ver todas as soluções', href: '/solucoes', visible: true },
    { label: 'Quem somos', href: '/quem-somos', visible: true },
    {
      label: 'Inteligência artificial',
      href: '/solucoes/agentes-ia',
      visible: false,
    },
    { label: 'Como trabalhamos', href: '/#como-trabalhamos', visible: false },
    { label: 'Contato', href: '/#contato', visible: false },
  ],
  // Mantemos os destinos para reativar a navegação quando necessário.
  solutionNavigation: [
    {
      label: 'Assistentes para sua equipe',
      href: '/solucoes/agentes-ia',
      visible: false,
    },
    { label: 'PACEC', href: '/solucoes/pacec', visible: false },
    { label: 'Ver todas as soluções', href: '/solucoes', visible: true },
  ],
} as const;

export const solutions: readonly MarketingSolution[] = [
  {
    id: 'sites-profissionais',
    index: '01',
    name: 'Sites profissionais e institucionais',
    category: 'capability',
    description:
      'Apresente sua empresa, explique seus serviços e facilite o contato de quem chega por indicação, pelas redes sociais ou pelas buscas. Criamos páginas adaptadas para celular, com informações claras e estrutura preparada para os buscadores.',
    audience:
      'Profissionais e empresas que precisam apresentar seus serviços na internet.',
    problem:
      'Informações espalhadas, apresentação incompleta e dificuldade para encontrar o contato da empresa.',
    href: whatsappHref,
    cta: 'Quero um site para minha empresa',
  },
  {
    id: 'automacao-comercial',
    index: '02',
    name: 'Organização do atendimento e das vendas',
    category: 'capability',
    description:
      'Acompanhe quem entrou em contato, o que já foi conversado e qual é o próximo passo. Desenvolvemos soluções para organizar solicitações, agendamentos e retornos, com menos tarefas repetitivas para sua equipe.',
    audience:
      'Equipes que recebem contatos e precisam acompanhar cada atendimento.',
    problem: 'Retornos esquecidos, informações dispersas e tarefas repetidas.',
    href: whatsappHref,
    cta: 'Quero organizar meu atendimento',
  },
  {
    id: 'integracoes',
    index: '03',
    name: 'Conexão entre sistemas',
    category: 'capability',
    description:
      'Sua equipe precisa copiar os mesmos dados em ferramentas diferentes? Criamos conexões para que informações sejam compartilhadas entre os sistemas compatíveis com o projeto, reduzindo digitação repetida e divergências.',
    audience: 'Empresas que utilizam diferentes ferramentas no dia a dia.',
    problem:
      'Cadastros duplicados e atualização manual das mesmas informações.',
    href: whatsappHref,
    cta: 'Quero conectar minhas ferramentas',
  },
  {
    id: 'sistemas-internos',
    index: '04',
    name: 'Sistemas sob medida',
    category: 'capability',
    description:
      'Quando as planilhas e os programas disponíveis já não atendem à rotina, desenvolvemos um sistema adaptado ao seu negócio. Reúna tarefas, cadastros e informações em um lugar que facilite o acompanhamento do trabalho.',
    audience:
      'Empresas que precisam de controles específicos para sua forma de trabalhar.',
    problem:
      'Dificuldade para acompanhar tarefas, consultar informações e organizar responsabilidades.',
    href: whatsappHref,
    cta: 'Preciso de um sistema',
  },
  {
    id: 'agentes-ia',
    index: '05',
    name: 'Assistentes com inteligência artificial',
    category: 'capability',
    description:
      'Desenvolvemos assistentes para responder dúvidas frequentes, consultar informações da empresa e apoiar tarefas do atendimento. Você define o que pode ser automatizado e quando a equipe deve participar.',
    audience:
      'Equipes que lidam com perguntas recorrentes e consultas frequentes a informações.',
    problem: 'Tempo gasto procurando respostas e repetindo orientações.',
    href: whatsappHref,
    cta: 'Entender como a IA pode ajudar',
  },
] as const;

export const workProcess = [
  {
    title: 'Entendemos sua necessidade',
    description: 'Conversamos sobre a rotina e o que precisa melhorar.',
  },
  {
    title: 'Definimos a proposta',
    description:
      'Apresentamos o escopo, as etapas e o prazo antes do início do projeto.',
  },
  {
    title: 'Desenvolvemos e validamos com você',
    description:
      'Construímos a solução e validamos as etapas combinadas com sua equipe.',
  },
  {
    title: 'Entregamos e combinamos o suporte',
    description:
      'Colocamos a solução em uso e definimos as condições de suporte contratadas.',
  },
] as const;

export const differentials = [
  'Entendimento da rotina antes do desenvolvimento',
  'Informações compartilhadas entre ferramentas',
  'Soluções adaptadas à forma de trabalhar da empresa',
  'Regras claras para automações e inteligência artificial',
  'Suporte conforme o escopo contratado',
] as const;
