import Link from 'next/link';

import { companyConfig } from '../../config/marketing';
import styles from './marketing.module.css';

export function Footer() {
  return (
    <footer className={styles.siteFooter} id="contato">
      <div className={`${styles.container} ${styles.footerGrid}`}>
        <div>
          <strong className={styles.footerBrand}>
            {companyConfig.brandName}
          </strong>
          <p>{companyConfig.brandDescriptor}</p>
        </div>
        <nav aria-label="Navegação do rodapé">
          {companyConfig.navigation.slice(0, 4).map((item) => (
            <Link href={item.href} key={item.href}>
              {item.label}
            </Link>
          ))}
        </nav>
        <address>
          <a href={`mailto:${companyConfig.email}`}>{companyConfig.email}</a>
          <a href={companyConfig.whatsappHref}>{companyConfig.whatsappLabel}</a>
        </address>
      </div>
      <div className={`${styles.container} ${styles.footerBottom}`}>
        <span>
          © {new Date().getFullYear()} {companyConfig.brandName}
        </span>
        <span>Soluções digitais para operações empresariais.</span>
      </div>
    </footer>
  );
}
