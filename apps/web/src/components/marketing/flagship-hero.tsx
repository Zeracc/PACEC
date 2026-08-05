import Link from 'next/link';

import { companyConfig } from '../../config/marketing';
import styles from './marketing.module.css';

const operatingPillars = [
  ['01', 'Contexto conectado', 'Documentos, regras e conhecimento interno'],
  ['02', 'Sistemas integrados', 'APIs, CRM, agenda e painéis operacionais'],
  ['03', 'Ações controladas', 'Permissões, logs e supervisão humana'],
] as const;

export function FlagshipHero() {
  return (
    <section className={styles.flagshipHero}>
      <div aria-hidden="true" className={styles.flagshipMap}>
        <i />
        <i />
        <i />
        <i />
        <span />
      </div>
      <div className={`${styles.container} ${styles.flagshipContent}`}>
        <p className={styles.eyebrow}>
          Carro-chefe · Agentes de IA integrados à operação
        </p>
        <h1>
          Agentes de IA que conectam <span>contexto, sistemas e ação.</span>
        </h1>
        <p className={styles.flagshipDescription}>
          Projetamos agentes conectados aos documentos, regras e APIs da empresa
          para consultar informações, executar etapas e encaminhar exceções com
          rastreabilidade e supervisão humana.
        </p>
        <div className={styles.heroActions}>
          <Link className={styles.button} href="/solucoes/agentes-ia">
            Conhecer agentes de IA <span aria-hidden="true">↗</span>
          </Link>
          <Link
            className={`${styles.button} ${styles.buttonSecondary}`}
            href={companyConfig.projectHref}
          >
            Agendar diagnóstico
          </Link>
        </div>
        <div className={styles.operatingPillars}>
          {operatingPillars.map(([index, title, description]) => (
            <div key={title}>
              <span>{index}</span>
              <strong>{title}</strong>
              <small>{description}</small>
            </div>
          ))}
        </div>
        <a className={styles.scrollCue} href="#solucoes">
          <span aria-hidden="true" />
          Explorar soluções
        </a>
      </div>
    </section>
  );
}
