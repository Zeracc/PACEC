import type { ReactNode } from 'react';

import { Footer } from './footer';
import { Header } from './header';
import styles from './marketing.module.css';

export function MarketingShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.marketingShell}>
      <Header />
      <main id="conteudo-principal">{children}</main>
      <Footer />
    </div>
  );
}
