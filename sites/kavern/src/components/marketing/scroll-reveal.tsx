'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

import styles from './marketing.module.css';

export function ScrollReveal() {
  const pathname = usePathname();

  useEffect(() => {
    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      !('IntersectionObserver' in window)
    )
      return;

    const selectors = [
      `.${styles.sectionHeading}`,
      `.${styles.solutionCard}`,
      `.${styles.showcaseCopy}`,
      `.${styles.timeline} > li`,
      `.${styles.differentialGrid} > article`,
      `.${styles.featureCard}`,
      `.${styles.useCaseCard}`,
      `.${styles.controlCard}`,
      `.${styles.processFlow} > div`,
      `.${styles.ctaCard}`,
    ];
    const elements = Array.from(
      document.querySelectorAll<HTMLElement>(selectors.join(',')),
    );

    if (!elements.length) return;

    document.documentElement.classList.add(styles.scrollRevealReady);
    elements.forEach((element, index) => {
      element.classList.add(styles.scrollRevealItem);
      element.style.setProperty('--reveal-delay', `${(index % 4) * 65}ms`);
    });

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;

          entry.target.classList.add(styles.scrollRevealVisible);
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
    );

    elements.forEach((element) => observer.observe(element));

    return () => {
      observer.disconnect();
      document.documentElement.classList.remove(styles.scrollRevealReady);
    };
  }, [pathname]);

  return null;
}
