import Link from 'next/link';
import type { ReactNode } from 'react';

import styles from './marketing.module.css';

interface ProductShowcaseProps {
  eyebrow: string;
  title: string;
  description: string;
  supportingText?: string;
  features: readonly string[];
  action: { label: string; href: string };
  visual: ReactNode;
  reversed?: boolean;
  screen?: boolean;
}

export function ProductShowcase({
  eyebrow,
  title,
  description,
  supportingText,
  features,
  action,
  visual,
  reversed = false,
  screen = false,
}: ProductShowcaseProps) {
  return (
    <section
      className={`${styles.section} ${screen ? styles.screenSection : ''}`}
    >
      <div
        className={`${styles.container} ${styles.showcase} ${reversed ? styles.showcaseReversed : ''}`}
      >
        <div className={styles.showcaseCopy}>
          <p className={styles.eyebrow}>{eyebrow}</p>
          <h2>{title}</h2>
          <p>{description}</p>
          {supportingText ? <p>{supportingText}</p> : null}
          <ul className={styles.checkList}>
            {features.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>
          <Link className={styles.textLink} href={action.href}>
            {action.label} <span aria-hidden="true">→</span>
          </Link>
        </div>
        <div>{visual}</div>
      </div>
    </section>
  );
}
