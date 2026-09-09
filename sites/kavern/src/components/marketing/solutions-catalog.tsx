import Link from 'next/link';

import type { MarketingSolution } from '../../config/marketing';
import styles from './institutional.module.css';
import { SolutionIcon } from './solution-icon';

const visuals: Record<string, { label: string }> = {
  'sites-profissionais': {
    label: 'Presença digital',
  },
  'automacao-comercial': {
    label: 'Atendimento e vendas',
  },
  'sistemas-internos': {
    label: 'Sua rotina, seu sistema',
  },
  'agentes-ia': {
    label: 'Automação e IA',
  },
};

export function SolutionsCatalog({
  solutions,
}: {
  solutions: readonly MarketingSolution[];
}) {
  return (
    <div className={styles.catalog}>
      {solutions
        .filter((solution) => solution.id !== 'integracoes')
        .map((solution, index) => {
          const visual = visuals[solution.id];
          return (
            <article
              className={styles.service}
              id={solution.id}
              key={solution.id}
              aria-labelledby={`${solution.id}-title`}
            >
              <div className={styles.serviceCopy}>
                <div className={styles.serviceLabel}>
                  <span>{visual.label}</span>
                  <span aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                </div>
                <div className={styles.serviceIcon}>
                  <SolutionIcon service={solution.id} />
                </div>
                <h3 id={`${solution.id}-title`}>{solution.name}</h3>
                <p>{solution.description}</p>
                <Link className={styles.serviceLink} href={solution.href}>
                  {solution.cta} <span aria-hidden="true">↗</span>
                </Link>
              </div>
            </article>
          );
        })}
    </div>
  );
}
