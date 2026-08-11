import type { Metadata } from 'next';

import {
  AgentFlowMockup,
  CTASection,
  FlagshipHero,
  MarketingShell,
  OperationsMockup,
  ProcessTimeline,
  ProductShowcase,
  SolutionCard,
} from '../src/components/marketing';
import styles from '../src/components/marketing/marketing.module.css';
import { differentials, solutions, workProcess } from '../src/config/marketing';

export const metadata: Metadata = {
  title: 'Agentes de IA integrados à operação',
  description:
    'Agentes de IA conectados ao contexto, documentos, regras e sistemas da empresa para executar processos controlados.',
};

const pacecFeatures = [
  'Captação de interessados',
  'Qualificação via WhatsApp',
  'Agendamento conectado à equipe',
  'Organização de documentos',
  'Follow-up comercial',
  'Visão centralizada do funil',
] as const;

const agentFeatures = [
  'Qualificação e encaminhamento de leads',
  'Consulta de documentos e informações internas',
  'Atualização de CRM, agenda ou painel',
  'Follow-ups e tarefas operacionais',
] as const;

export default function HomePage() {
  const homeSolutions = solutions.toSorted(
    (first, second) =>
      Number(Boolean(second.flagship)) - Number(Boolean(first.flagship)),
  );

  return (
    <MarketingShell>
      <FlagshipHero />

      <div className={styles.positioningBand}>
        <p className={styles.container}>
          IA + regras de negócio + documentos + APIs + supervisão humana quando
          necessária.
        </p>
      </div>

      <section className={styles.section} id="solucoes">
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>O que fazemos</p>
            <h2>Soluções para cada camada da operação.</h2>
            <p>
              Produtos e desenvolvimento sob medida para substituir tarefas
              dispersas por fluxos claros, integrados e rastreáveis.
            </p>
          </header>
          <div className={styles.solutionGrid}>
            {homeSolutions.map((solution) => (
              <SolutionCard key={solution.id} solution={solution} />
            ))}
          </div>
        </div>
      </section>

      <div className={styles.sectionAlt}>
        <ProductShowcase
          action={{
            label: 'Conhecer agentes de IA',
            href: '/solucoes/agentes-ia',
          }}
          description="Conectamos agentes de IA ao contexto do negócio, documentos, APIs e regras operacionais para que eles possam atender, qualificar, consultar dados, atualizar sistemas e escalar exceções para o time."
          eyebrow="Carro-chefe / Automação inteligente"
          features={agentFeatures}
          reversed
          screen
          title="IA que participa do processo — não apenas responde mensagens."
          visual={<AgentFlowMockup />}
        />
      </div>

      <ProductShowcase
        action={{
          label: 'Conhecer o PACEC',
          href: '/solucoes/pacec',
        }}
        description="Centralize a jornada comercial, mantenha o histórico acessível e dê à equipe uma visão comum sobre cada oportunidade — sem prometer substituir o trabalho consultivo do escritório."
        eyebrow="Primeiro produto vertical"
        features={pacecFeatures}
        screen
        title="PACEC: operação comercial organizada para escritórios contábeis."
        visual={<OperationsMockup />}
      />

      <section className={styles.section} id="como-trabalhamos">
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Como trabalhamos</p>
            <h2>Da compreensão do processo à evolução em produção.</h2>
            <p>
              Cada etapa reduz incertezas e deixa claros o escopo, os controles
              e as responsabilidades da solução.
            </p>
          </header>
          <ProcessTimeline steps={workProcess} />
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionAlt}`}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Diferenciais</p>
            <h2>
              Tecnologia construída para continuar funcionando e evoluindo.
            </h2>
          </header>
          <div className={styles.differentialGrid}>
            {differentials.map((item, index) => (
              <article key={item}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <h3>{item}</h3>
              </article>
            ))}
          </div>
        </div>
      </section>

      <CTASection
        actionLabel="Agendar uma conversa"
        description="Vamos entender onde a operação perde tempo, contexto ou controle e definir um próximo passo viável."
        title="Seu processo já funciona. Agora ele precisa escalar."
      />
    </MarketingShell>
  );
}
