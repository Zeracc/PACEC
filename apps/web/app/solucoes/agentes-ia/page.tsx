import type { Metadata } from 'next';

import {
  AgentFlowMockup,
  ArchitectureMockup,
  CTASection,
  Hero,
  MarketingShell,
} from '../../../src/components/marketing';
import styles from '../../../src/components/marketing/marketing.module.css';

export const metadata: Metadata = {
  title: 'Agentes de IA e automação inteligente',
  description:
    'Agentes conectados ao contexto, documentos, regras e sistemas da empresa para executar processos controlados.',
};

const agentCapabilities = [
  {
    title: 'Atender e qualificar',
    description:
      'Conduzir conversas dentro de um roteiro, coletar dados e encaminhar o contato ao responsável adequado.',
  },
  {
    title: 'Consultar informações',
    description:
      'Localizar respostas em documentos e fontes autorizadas, preservando a referência usada na consulta.',
  },
  {
    title: 'Atualizar sistemas',
    description:
      'Registrar dados em CRM, agenda, painel ou outro sistema quando a regra e a permissão permitirem.',
  },
  {
    title: 'Executar tarefas',
    description:
      'Disparar follow-ups, criar atividades e organizar filas operacionais com critérios previamente definidos.',
  },
  {
    title: 'Identificar exceções',
    description:
      'Reconhecer ausência de informação, conflito de regra ou situação fora do escopo automatizado.',
  },
  {
    title: 'Encaminhar ao time',
    description:
      'Entregar o contexto coletado e a razão do encaminhamento para uma revisão humana objetiva.',
  },
] as const;

const controls = [
  {
    title: 'Permissões',
    description:
      'O agente acessa apenas fontes e ações autorizadas para aquele fluxo.',
  },
  {
    title: 'Logs',
    description:
      'Consultas, ferramentas acionadas e resultados relevantes ficam registrados.',
  },
  {
    title: 'Validações',
    description:
      'Dados e condições são conferidos antes de uma ação ser efetivada.',
  },
  {
    title: 'Limites de ação',
    description:
      'Regras definem o que pode ser executado automaticamente e o que exige aprovação.',
  },
  {
    title: 'Encaminhamento humano',
    description:
      'Exceções e decisões sensíveis chegam ao time com o contexto já organizado.',
  },
  {
    title: 'Evolução supervisionada',
    description:
      'O comportamento é acompanhado e ajustado conforme os processos mudam.',
  },
] as const;

const useCases = [
  ['Atendimento', 'Triagem inicial e respostas baseadas em fontes aprovadas.'],
  ['Qualificação', 'Coleta de dados, aplicação de critérios e encaminhamento.'],
  ['Documentos', 'Consulta, orientação e identificação de pendências.'],
  ['CRM', 'Criação e atualização de registros dentro das permissões.'],
  ['Agenda', 'Consulta de disponibilidade, agendamento e confirmação.'],
  [
    'Processos internos',
    'Filas, follow-ups, registros e tarefas orientadas por regras.',
  ],
] as const;

export default function AgentsPage() {
  return (
    <MarketingShell>
      <Hero
        compact
        description="Combinamos IA, regras de negócio, documentos e integrações para executar etapas controladas de processos empresariais — com limites claros e participação humana quando necessária."
        eyebrow="IA aplicada a processos"
        primaryAction={{ label: 'Solicitar diagnóstico', href: '/#contato' }}
        secondaryAction={{ label: 'Ver todas as soluções', href: '/solucoes' }}
        title="Agentes de IA conectados à operação da sua empresa."
        visual={<ArchitectureMockup />}
      />

      <section className={styles.section}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>O que um agente pode fazer</p>
            <h2>
              Participar do fluxo com contexto, ferramentas e responsabilidade.
            </h2>
            <p>
              Um agente útil não é apenas uma caixa de mensagens. Ele recebe um
              objetivo delimitado, acessa fontes autorizadas e opera dentro das
              regras definidas para o processo.
            </p>
          </header>
          <div className={styles.featureGrid}>
            {agentCapabilities.map((capability, index) => (
              <article className={styles.featureCard} key={capability.title}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <h3>{capability.title}</h3>
                <p>{capability.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionAlt}`}>
        <div className={`${styles.container} ${styles.showcase}`}>
          <div className={styles.showcaseCopy}>
            <p className={styles.eyebrow}>Conexão com sistemas existentes</p>
            <h2>O agente consulta e age por integrações definidas.</h2>
            <p>
              Documentos, base de conhecimento, CRM, agenda, ERP, painel e APIs
              podem ser conectados conforme a necessidade. Cada ferramenta tem
              uma finalidade, uma permissão e um retorno esperado.
            </p>
            <div className={styles.notice}>
              <span>01</span>
              <div>
                <strong>Sem acesso genérico à operação</strong>
                <p>
                  A conexão é desenhada por processo. Fontes, ações e dados
                  sensíveis são delimitados antes da implantação.
                </p>
              </div>
            </div>
          </div>
          <AgentFlowMockup />
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Controles operacionais</p>
            <h2>Autonomia definida por regras, não por promessa.</h2>
            <p>
              Ações críticas não são delegadas sem critérios. O fluxo prevê
              alçadas, registros e pontos de revisão compatíveis com o risco.
            </p>
          </header>
          <div className={styles.controlGrid}>
            {controls.map((control, index) => (
              <article className={styles.controlCard} key={control.title}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <h3>{control.title}</h3>
                <p>{control.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionAlt}`}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Casos de uso</p>
            <h2>
              Aplicações práticas em etapas repetitivas e orientadas por
              contexto.
            </h2>
          </header>
          <div className={styles.useCaseGrid}>
            {useCases.map(([title, description], index) => (
              <article className={styles.useCaseCard} key={title}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <h3>{title}</h3>
                <p>{description}</p>
              </article>
            ))}
          </div>
          <div className={`${styles.notice} ${styles.noticeSpaced}`}>
            <span>!</span>
            <div>
              <strong>Decisões sensíveis permanecem sob controle humano</strong>
              <p>
                O agente pode preparar informações, validar critérios e sugerir
                o próximo passo. Aprovações críticas seguem com a pessoa ou a
                função responsável definida pela empresa.
              </p>
            </div>
          </div>
        </div>
      </section>

      <CTASection
        actionLabel="Solicitar diagnóstico do processo"
        description="Mapeamos o objetivo, as fontes, as ações permitidas, as exceções e os pontos de supervisão antes de propor a automação."
        eyebrow="Diagnóstico de automação inteligente"
        title="Descubra onde um agente pode apoiar sua operação com segurança."
      />
    </MarketingShell>
  );
}
