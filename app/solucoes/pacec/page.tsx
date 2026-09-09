import {
  CTASection,
  Hero,
  MarketingShell,
  OperationsMockup,
  PacecMockup,
} from '../../../src/components/marketing';
import styles from '../../../src/components/marketing/marketing.module.css';
import { companyConfig } from '../../../src/config/marketing';
import { marketingMetadata } from '../../../src/config/marketing-metadata';

export const metadata = marketingMetadata({
  title: 'PACEC para escritórios contábeis',
  description:
    'Organize a captação, qualificação, agenda, documentos e acompanhamento da operação comercial do escritório contábil.',
});

const pacecFlow = [
  'Lead',
  'Qualificação',
  'Agendamento',
  'Documentos',
  'Conversão',
] as const;

const pacecCapabilities = [
  {
    title: 'Entrada organizada',
    description:
      'Registre a origem, os dados essenciais e o histórico do interessado em um fluxo comum para a equipe.',
  },
  {
    title: 'Qualificação via WhatsApp',
    description:
      'Colete informações comerciais com consistência e encaminhe situações que precisam de atendimento humano.',
  },
  {
    title: 'Agenda conectada',
    description:
      'Organize horários, confirmações e responsáveis sem perder o vínculo com a oportunidade.',
  },
  {
    title: 'Documentos no contexto',
    description:
      'Acompanhe solicitações e pendências de documentos junto ao histórico comercial do lead.',
  },
  {
    title: 'Follow-up rastreável',
    description:
      'Mantenha próximos passos, retornos e tentativas visíveis para reduzir oportunidades esquecidas.',
  },
  {
    title: 'Funil centralizado',
    description:
      'Dê à gestão e ao time uma visão compartilhada da situação de cada contato e do volume por etapa.',
  },
] as const;

export default function PacecPage() {
  return (
    <MarketingShell>
      <Hero
        compact
        description="O PACEC organiza e automatiza partes da operação comercial do escritório: da entrada do interessado ao acompanhamento da conversão, mantendo contexto, responsáveis e próximos passos em um só fluxo."
        eyebrow="Produto vertical / Escritórios contábeis"
        primaryAction={{
          label: 'Solicitar demonstração',
          href: companyConfig.whatsappHref,
        }}
        secondaryAction={{ label: 'Ver todas as soluções', href: '/solucoes' }}
        title="Transforme conversas comerciais em uma operação organizada."
        visual={<PacecMockup />}
      />

      <section className={styles.section}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Fluxo comercial</p>
            <h2>Uma jornada visível do primeiro contato à conversão.</h2>
            <p>
              Cada etapa mantém as informações necessárias para a próxima ação
              da equipe, sem tratar a abertura de empresa como um processo
              totalmente autônomo.
            </p>
          </header>
          <div className={styles.processFlow}>
            {pacecFlow.map((step, index) => (
              <div key={step}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <strong>{step}</strong>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionAlt}`}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Operação centralizada</p>
            <h2>O time trabalha com o mesmo contexto comercial.</h2>
          </header>
          <div className={styles.featureGrid}>
            {pacecCapabilities.map((capability, index) => (
              <article className={styles.featureCard} key={capability.title}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <h3>{capability.title}</h3>
                <p>{capability.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={`${styles.container} ${styles.showcase}`}>
          <div className={styles.showcaseCopy}>
            <p className={styles.eyebrow}>Painel demonstrativo</p>
            <h2>Indicadores e movimentações em uma visão operacional.</h2>
            <p>
              O painel ajuda a acompanhar volume, etapas, agendamentos e
              atividades. Os números exibidos são demonstrativos e não
              representam resultados prometidos.
            </p>
            <div className={styles.notice}>
              <span>01</span>
              <div>
                <strong>Automação com responsabilidade definida</strong>
                <p>
                  O PACEC apoia o atendimento e a organização comercial. Casos
                  consultivos, exceções e decisões do escritório continuam com
                  as pessoas responsáveis.
                </p>
              </div>
            </div>
          </div>
          <OperationsMockup />
        </div>
      </section>

      <CTASection
        actionLabel="Solicitar demonstração"
        description="Apresente o fluxo comercial atual do seu escritório e veja como o PACEC pode organizá-lo."
        eyebrow="Demonstração do PACEC"
        title="Uma operação comercial mais clara começa por um fluxo bem definido."
      />
    </MarketingShell>
  );
}
