import Link from 'next/link';
import type { ReactNode } from 'react';

import styles from './marketing.module.css';

interface HeroAction {
  label: string;
  href: string;
}

interface HeroProps {
  eyebrow: string;
  title: string;
  description: string;
  supportingText?: string;
  note?: string;
  primaryAction: HeroAction;
  secondaryAction?: HeroAction;
  visual: ReactNode;
  compact?: boolean;
}

export function Hero({
  eyebrow,
  title,
  description,
  supportingText,
  note,
  primaryAction,
  secondaryAction,
  visual,
  compact = false,
}: HeroProps) {
  return (
    <section className={`${styles.hero} ${compact ? styles.heroCompact : ''}`}>
      <div className={`${styles.container} ${styles.heroGrid}`}>
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>{eyebrow}</p>
          <h1>{title}</h1>
          <p className={styles.heroDescription}>{description}</p>
          {supportingText ? (
            <p className={styles.heroDescription}>{supportingText}</p>
          ) : null}
          {note ? <p className={styles.heroDescription}>{note}</p> : null}
          <div className={styles.heroActions}>
            <Link className={styles.button} href={primaryAction.href}>
              {primaryAction.label}
              <span aria-hidden="true">↗</span>
            </Link>
            {secondaryAction ? (
              <Link
                className={`${styles.button} ${styles.buttonSecondary}`}
                href={secondaryAction.href}
              >
                {secondaryAction.label}
              </Link>
            ) : null}
          </div>
        </div>
        <div className={styles.heroVisual}>{visual}</div>
      </div>
    </section>
  );
}
