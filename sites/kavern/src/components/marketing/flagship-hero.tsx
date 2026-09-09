import Link from 'next/link';

import { companyConfig } from '../../config/marketing';
import { AnimatedGlobe } from './animated-globe';
import layout from './institutional.module.css';
import styles from './marketing.module.css';

const categories = [
  ['Sites profissionais', '#sites-profissionais'],
  ['Atendimento organizado', '#automacao-comercial'],
  ['Sistemas sob medida', '#sistemas-internos'],
  ['Automação e IA', '#agentes-ia'],
] as const;

export function FlagshipHero({
  solutionsHref = '#solucoes',
}: {
  solutionsHref?: string;
}) {
  return (
    <section className={layout.hero}>
      <div className={`${styles.container} ${layout.heroContent}`}>
        <div>
          <p className={styles.eyebrow}>Sites, sistemas e automações</p>
          <h1>
            <span className={layout.outline}>Tecnologia para</span> apresentar
            sua empresa, organizar o atendimento e{' '}
            <span className={layout.accent}>simplificar o trabalho.</span>
          </h1>
          <div className={layout.heroBottom}>
            <p>
              Criamos sites profissionais, sistemas sob medida e automações que
              ajudam sua equipe a acompanhar clientes, compartilhar informações
              e reduzir tarefas manuais.
            </p>
            <div>
              <p className={layout.heroInvitation}>
                Conte o que sua empresa precisa melhorar. Nós ajudamos a definir
                a solução.
              </p>
              <div className={layout.heroActions}>
                <Link
                  className={styles.button}
                  href={companyConfig.projectHref}
                >
                  Conversar sobre minha empresa{' '}
                  <span aria-hidden="true">↗</span>
                </Link>
                <Link className={layout.secondaryLink} href={solutionsHref}>
                  Conhecer as soluções <span aria-hidden="true">↓</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
        <AnimatedGlobe />
      </div>
      <nav
        className={layout.categoryStrip}
        aria-label="Soluções para sua empresa"
      >
        <div className={styles.container}>
          {categories.map(([title, href]) => (
            <Link href={href} key={title}>
              <span className={layout.categoryDot} aria-hidden="true" />
              {title}
              <span aria-hidden="true">↗</span>
            </Link>
          ))}
        </div>
      </nav>
    </section>
  );
}
