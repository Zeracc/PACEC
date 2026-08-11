import Link from 'next/link';

import type { MarketingSolution } from '../../config/marketing';
import styles from './marketing.module.css';

interface SolutionCardProps {
  solution: MarketingSolution;
  detailed?: boolean;
}

export function SolutionCard({
  solution,
  detailed = false,
}: SolutionCardProps) {
  return (
    <article
      className={`${styles.solutionCard} ${solution.featured ? styles.solutionFeatured : ''} ${solution.flagship ? styles.solutionFlagship : ''}`}
    >
      <div className={styles.cardTopline}>
        <span>{solution.index}</span>
        <span>
          {solution.flagship
            ? 'Carro-chefe'
            : solution.category === 'product'
              ? 'Produto'
              : 'Capacidade'}
        </span>
      </div>
      <h3>{solution.name}</h3>
      <p>{solution.description}</p>
      {detailed ? (
        <dl className={styles.solutionDetails}>
          <div>
            <dt>Para quem</dt>
            <dd>{solution.audience}</dd>
          </div>
          <div>
            <dt>Problema atendido</dt>
            <dd>{solution.problem}</dd>
          </div>
        </dl>
      ) : null}
      <Link className={styles.textLink} href={solution.href}>
        {solution.cta} <span aria-hidden="true">→</span>
      </Link>
    </article>
  );
}
