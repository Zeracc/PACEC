'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { companyConfig } from '../../config/marketing';
import styles from './marketing.module.css';

function Brand() {
  return (
    <span className={styles.brandLockup}>
      <span aria-hidden="true" className={styles.brandSignal} />
      <span>
        <strong>{companyConfig.brandName}</strong>
        <small>{companyConfig.brandDescriptor}</small>
      </span>
    </span>
  );
}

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
      <div className={`${styles.container} ${styles.headerInner}`}>
        <Link aria-label="Ir para a página inicial" href="/">
          <Brand />
        </Link>

        <nav aria-label="Navegação principal" className={styles.desktopNav}>
          <details className={styles.solutionsMenu}>
            <summary>
              Soluções <span aria-hidden="true">⌄</span>
            </summary>
            <div className={styles.solutionsDropdown}>
              <Link href="/solucoes/agentes-ia">
                <span>01 / Carro-chefe</span>
                <strong>Agentes de IA</strong>
                <small>Contexto, integrações e ações controladas</small>
              </Link>
              <Link href="/solucoes/pacec">
                <span>02 / Produto vertical</span>
                <strong>PACEC</strong>
                <small>Operação comercial para escritórios contábeis</small>
              </Link>
              <Link href="/solucoes">
                <span>Hub</span>
                <strong>Ver todas as soluções</strong>
              </Link>
            </div>
          </details>
          <Link href="/solucoes/agentes-ia">Agentes de IA</Link>
          <Link href="/solucoes/pacec">PACEC</Link>
          <Link href="/#como-trabalhamos">Como trabalhamos</Link>
          <Link href="/#contato">Contato</Link>
        </nav>

        <Link
          className={`${styles.button} ${styles.buttonSmall}`}
          href={companyConfig.projectHref}
        >
          Agendar conversa
        </Link>

        <details className={styles.mobileMenu}>
          <summary aria-label="Abrir menu de navegação">Menu</summary>
          <nav aria-label="Navegação para dispositivos móveis">
            {companyConfig.navigation.map((item) => (
              <Link href={item.href} key={item.href}>
                {item.label}
              </Link>
            ))}
            <Link href={companyConfig.projectHref}>Agendar conversa</Link>
          </nav>
        </details>
      </div>
    </header>
  );
}
