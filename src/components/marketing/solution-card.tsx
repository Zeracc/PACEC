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
      id={solution.id}
      className={`${styles.solutionCard} ${solution.featured ? styles.solutionFeatured : ''} ${solution.flagship ? styles.solutionFlagship : ''}`}
    >
      <h3>{solution.name}</h3>
      <p>{solution.description}</p>
      {detailed ? (
        <dl className={styles.solutionDetails}>
          <div>
            <dt>Ideal para</dt>
            <dd>{solution.audience}</dd>
          </div>
          <div>
            <dt>Ajuda a resolver</dt>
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
