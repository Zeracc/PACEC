'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { companyConfig } from '../../config/marketing';
import { Brand } from './brand';
import legal from './legal.module.css';
import styles from './marketing.module.css';

export function Header() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const updateHeader = () => setScrolled(window.scrollY > 20);
    updateHeader();
    window.addEventListener('scroll', updateHeader, { passive: true });
    return () => window.removeEventListener('scroll', updateHeader);
  }, []);

  return (
    <header
      className={`${styles.siteHeader} ${scrolled ? styles.siteHeaderScrolled : ''}`}
    >
      <a className={styles.skipLink} href="#conteudo-principal">
        Pular para o conteúdo
      </a>
      <div
        className={`${styles.container} ${styles.headerInner} ${legal.headerWithContact}`}
      >
        <Link aria-label="Ir para a página inicial" href="/">
          <Brand />
        </Link>

        <nav aria-label="Navegação principal" className={styles.desktopNav}>
          <Link href="/quem-somos">Quem somos</Link>
          <details className={styles.solutionsMenu}>
            <summary>
              Soluções <span aria-hidden="true">⌄</span>
            </summary>
            <div className={styles.solutionsDropdown}>
              {companyConfig.solutionNavigation
                .filter((item) => item.visible)
                .map((item) => (
                  <Link href={item.href} key={item.href}>
                    <strong>{item.label}</strong>
                  </Link>
                ))}
            </div>
          </details>
        </nav>

        <details className={styles.mobileMenu}>
          <summary aria-label="Abrir menu de navegação">Menu</summary>
          <nav aria-label="Navegação para dispositivos móveis">
            {companyConfig.navigation
              .filter((item) => item.visible)
              .map((item) => (
                <Link href={item.href} key={item.href}>
                  {item.label}
                </Link>
              ))}
          </nav>
        </details>
        {companyConfig.whatsappHref ? (
          <a
            className={legal.contactButton}
            href={companyConfig.whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>Vamos conversar</span>
            <span aria-hidden="true">↗</span>
          </a>
        ) : (
          <button
            className={legal.contactButton}
            type="button"
            disabled
            title="WhatsApp comercial em configuração"
          >
            <span>Vamos conversar</span>
            <span aria-hidden="true">↗</span>
          </button>
        )}
      </div>
    </header>
  );
}
