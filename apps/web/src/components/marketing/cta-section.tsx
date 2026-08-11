import Link from 'next/link';

import { companyConfig } from '../../config/marketing';
import styles from './marketing.module.css';

interface CTASectionProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actionLabel: string;
}

export function CTASection({
  eyebrow = 'Próximo passo',
  title,
  description,
  actionLabel,
}: CTASectionProps) {
  return (
    <section className={styles.ctaSection}>
      <div className={`${styles.container} ${styles.ctaCard}`}>
        <div>
          <p className={styles.eyebrow}>{eyebrow}</p>
          <h2>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        <Link
          className={styles.button}
          href={companyConfig.projectHref}
          rel="noreferrer"
          target="_blank"
        >
          {actionLabel}
          <span aria-hidden="true">↗</span>
        </Link>
      </div>
    </section>
  );
}
