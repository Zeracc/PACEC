import Link from 'next/link';

import { companyConfig } from '../../config/marketing';
import { Brand } from './brand';
import legal from './legal.module.css';
import styles from './marketing.module.css';

export function Footer() {
  return (
    <footer className={styles.siteFooter} id="contato">
      <div
        className={`${styles.container} ${styles.footerGrid} ${legal.footerGrid}`}
      >
        <div>
          <Link href="/" aria-label="KAVERN — página inicial">
            <Brand />
          </Link>
          <p>Sites, sistemas e automações para empresas.</p>
        </div>
        <nav aria-label="Navegação do rodapé">
          {companyConfig.navigation
            .filter((item) => item.visible)
            .map((item) => (
              <Link href={item.href} key={item.href}>
                {item.label}
              </Link>
            ))}
        </nav>
        <div className={styles.contactPending}>
          <strong>Fale sobre sua necessidade</strong>
          <a
            href={companyConfig.linkedinHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            LinkedIn ↗
          </a>
          {companyConfig.whatsappHref ? (
            <a
              href={companyConfig.whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              Conversar pelo WhatsApp ↗
            </a>
          ) : (
            <p>Canal de contato comercial em configuração.</p>
          )}
        </div>
        <nav aria-label="Legal">
          <strong>Legal</strong>
          <Link href="/legal#diretrizes">Diretrizes de uso</Link>
          <Link href="/legal#informacoes-legais">Informações legais</Link>
          <Link href="/legal#seguranca">Segurança</Link>
          <Link href="/legal#privacidade">Privacidade</Link>
        </nav>
      </div>
      <div className={`${styles.container} ${styles.footerBottom}`}>
        <span>
          © {new Date().getFullYear()} {companyConfig.brandName}
        </span>
        <span>Sites, sistemas e automações.</span>
      </div>
    </footer>
  );
}
