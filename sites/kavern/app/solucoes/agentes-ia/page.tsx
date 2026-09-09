import {
  AgentFlowMockup,
  ArchitectureMockup,
  CTASection,
  Hero,
  MarketingShell,
} from '../../../src/components/marketing';
import styles from '../../../src/components/marketing/marketing.module.css';
import { companyConfig } from '../../../src/config/marketing';
import { marketingMetadata } from '../../../src/config/marketing-metadata';

export const metadata = marketingMetadata({
  title: 'Inteligência artificial no dia a dia',
  description:
    'Assistentes com inteligência artificial para apoiar o atendimento, consultar informações e executar tarefas definidas com sua empresa.',
});

const agentCapabilities = [
  {
    title: 'Receber e organizar solicitações',
    description:
      'Fazer perguntas iniciais e reunir as informações necessárias para dar continuidade ao atendimento.',
  },
  {
    title: 'Encontrar informações',
    description:
      'Consultar documentos e orientações aprovadas pela empresa para apoiar as respostas.',
  },
  {
    title: 'Registrar dados',
    description:
      'Preencher ou atualizar informações nos sistemas conectados, conforme as regras definidas.',
  },
  {
    title: 'Apoiar tarefas de rotina',
    description:
      'Criar atividades e lembretes de acompanhamento conforme o processo combinado.',
  },
  {
    title: 'Reconhecer quando precisa de ajuda',
    description:
      'Identificar informações ausentes ou situações fora do previsto e solicitar revisão.',
  },
  {
    title: 'Encaminhar para a equipe',
    description:
      'Repassar o atendimento com um resumo do que já foi informado.',
  },
] as const;

const controls = [
  {
    title: 'Acessos permitidos',
    description:
      'O assistente consulta apenas as fontes autorizadas para aquele trabalho.',
  },
  {
    title: 'Histórico das ações',
    description:
      'As consultas e tarefas relevantes ficam registradas para acompanhamento.',
  },
  {
    title: 'Conferência antes de agir',
    description:
      'Informações e condições podem ser conferidas antes de uma tarefa ser concluída.',
  },
  {
    title: 'Tarefas permitidas',
    description:
      'As regras definem o que pode ser feito automaticamente e o que exige aprovação.',
  },
  {
    title: 'Revisão pela equipe',
    description:
      'Situações fora do previsto chegam à equipe com as informações já reunidas.',
  },
  {
    title: 'Ajustes ao longo do uso',
    description:
      'O funcionamento pode ser acompanhado e ajustado quando a rotina mudar.',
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
        description="Criamos assistentes com inteligência artificial para apoiar o atendimento, consultar informações e executar tarefas definidas junto com sua empresa."
        supportingText="Por exemplo: receber uma solicitação, coletar as informações iniciais, consultar orientações aprovadas e encaminhar o atendimento à pessoa responsável."
        note="As funções dependem das ferramentas disponíveis e das regras combinadas para cada projeto."
        eyebrow="Inteligência artificial no dia a dia"
        primaryAction={{
          label: 'Avaliar uma aplicação na minha empresa',
          href: companyConfig.whatsappHref,
        }}
        secondaryAction={{
          label: 'Conhecer outras soluções',
          href: '/solucoes',
        }}
        title="Sua equipe responde as mesmas perguntas todos os dias?"
        visual={<ArchitectureMockup />}
      />

      <section className={styles.section}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Possibilidades para sua empresa</p>
            <h2>Veja como um assistente pode ajudar sua equipe.</h2>
            <p>
              Cada projeto é desenvolvido conforme a necessidade da empresa, as
              ferramentas disponíveis e as tarefas que podem ser automatizadas.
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
            <h2>Conectado às ferramentas que sua equipe utiliza.</h2>
            <p>
              Conforme a disponibilidade de integração, o assistente pode
              consultar documentos, acessar agendas e registrar informações nos
              sistemas da empresa.
            </p>
            <div className={styles.notice}>
              <span>01</span>
              <div>
                <strong>Acesso definido para cada projeto</strong>
                <p>
                  A empresa escolhe quais fontes podem ser consultadas e quais
                  ações o assistente pode executar.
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
            <p className={styles.eyebrow}>Regras e acompanhamento</p>
            <h2>Você define o que o assistente pode fazer.</h2>
            <p>
              As informações que ele pode consultar, as tarefas permitidas e os
              momentos de revisão pela equipe são combinados antes da
              implantação.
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
        actionLabel="Conversar sobre minha necessidade"
        description="Pode ser a apresentação na internet, a organização do atendimento ou uma tarefa que toma tempo todos os dias. Conte sua necessidade para avaliarmos o próximo passo."
        title="O que você gostaria de melhorar na sua empresa?"
      />
    </MarketingShell>
  );
}
