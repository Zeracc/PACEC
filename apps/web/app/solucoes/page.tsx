import type { Metadata } from 'next';

import {
  CTASection,
  Hero,
  MarketingShell,
  SolutionCard,
} from '../../src/components/marketing';
import styles from '../../src/components/marketing/marketing.module.css';
import { solutions } from '../../src/config/marketing';

export const metadata: Metadata = {
  title: 'Soluções',
  description:
    'Produtos e capacidades para automação, integração, sistemas internos e agentes de IA aplicados a operações empresariais.',
};

function SolutionsOverview() {
  return (
    <div className={styles.introStats} aria-label="Visão geral das soluções">
      <div>
        <span>01</span>
        <strong>Produto vertical próprio</strong>
      </div>
      <div>
        <span>02</span>
        <strong>Integrações rastreáveis</strong>
      </div>
      <div>
        <span>03</span>
        <strong>Sistemas sob medida</strong>
      </div>
      <div>
        <span>04</span>
        <strong>Automação com controle</strong>
      </div>
    </div>
  );
}

export default function SolutionsPage() {
  return (
    <MarketingShell>
      <Hero
        compact
        description="Reunimos produto próprio e capacidades de desenvolvimento para transformar pontos de atrito da operação em sistemas, integrações e fluxos sustentáveis."
        eyebrow="Hub de soluções"
        primaryAction={{ label: 'Ver o PACEC', href: '/solucoes/pacec' }}
        secondaryAction={{
          label: 'Explorar agentes de IA',
          href: '/solucoes/agentes-ia',
        }}
        title="Soluções para digitalizar a operação sem perder o controle."
        visual={<SolutionsOverview />}
      />

      <section className={styles.section}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Catálogo</p>
            <h2>
              Um produto especializado e capacidades que trabalham em conjunto.
            </h2>
            <p>
              O PACEC é o primeiro produto vertical do hub. As demais frentes
              são combinadas conforme o processo, o contexto técnico e a
              necessidade de cada empresa.
            </p>
          </header>
          <div className={`${styles.solutionGrid} ${styles.hubGrid}`}>
            {solutions.map((solution) => (
              <SolutionCard detailed key={solution.id} solution={solution} />
            ))}
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionAlt}`}>
        <div className={`${styles.container} ${styles.statement}`}>
          <div>
            <p className={styles.eyebrow}>Como combinamos</p>
            <h2>A solução começa no processo, não na ferramenta.</h2>
          </div>
          <p>
            Uma demanda pode exigir apenas uma integração bem definida ou
            combinar painel operacional, automações e um agente com permissões
            específicas. O desenho considera dependências, exceções, dados e
            quem precisa validar cada etapa antes do desenvolvimento.
          </p>
        </div>
      </section>

      <CTASection
        actionLabel="Falar sobre meu projeto"
        description="Compartilhe o processo que precisa de mais organização, integração ou escala."
        title="Vamos identificar a solução adequada para a sua operação."
      />
    </MarketingShell>
  );
}
