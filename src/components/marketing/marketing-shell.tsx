import type { ReactNode } from 'react';

import { Footer } from './footer';
import { Header } from './header';
import styles from './marketing.module.css';
import { ScrollReveal } from './scroll-reveal';
import { SpaceBackground } from './space-background';

export function MarketingShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.marketingShell}>
      <SpaceBackground />
      <ScrollReveal />
      <Header />
      <main id="conteudo-principal">{children}</main>
      <Footer />
    </div>
  );
}
