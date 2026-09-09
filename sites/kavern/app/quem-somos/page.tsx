import Image from 'next/image';

import { CTASection, MarketingShell } from '../../src/components/marketing';
import about from '../../src/components/marketing/about.module.css';
import styles from '../../src/components/marketing/marketing.module.css';
import { companyConfig } from '../../src/config/marketing';
import { marketingMetadata } from '../../src/config/marketing-metadata';

export const metadata = marketingMetadata({
  title: 'Quem somos',
  description:
    'Conheça Kyle e Nicolas, sócios da KAVERN, nossa experiência em desenvolvimento e engenharia de software, missão, visão e valores.',
});

export default function AboutPage() {
  return (
    <MarketingShell>
      <section className={`${styles.container} ${about.opening}`}>
        <p className={styles.eyebrow}>Quem somos</p>
        <h1>Tecnologia começa com uma boa conversa.</h1>
        <div className={about.intro}>
          <p>
            Na KAVERN, criamos sites, sistemas e automações para empresas que
            querem melhorar sua presença na internet e organizar o trabalho do
            dia a dia.
          </p>
          <p>
            Desenvolvemos desde uma página profissional até soluções para
            acompanhar clientes, agendar atendimentos, conectar ferramentas e
            automatizar tarefas repetitivas. Cada projeto é definido a partir da
            necessidade e da realidade do negócio.
          </p>
        </div>
      </section>
      <section
        className={`${styles.container} ${about.principles}`}
        aria-label="Missão, visão e valores"
      >
        <article>
          <span>01 / Missão</span>
          <h2>Simplificar o trabalho.</h2>
          <p>
            Transformar necessidades reais em soluções digitais claras e úteis,
            aproximando empresas de seus clientes e reduzindo o esforço das
            tarefas do dia a dia.
          </p>
        </article>
        <article>
          <span>02 / Visão</span>
          <h2>Crescer junto com cada negócio.</h2>
          <p>
            Ser uma referência de confiança para empresas que buscam evoluir com
            tecnologia, construindo relações duradouras e soluções que
            acompanhem sua realidade.
          </p>
        </article>
        <article className={about.values}>
          <span>03 / Valores</span>
          <h2>O que orienta nossas escolhas.</h2>
          <dl>
            <div>
              <dt>Clareza</dt>
              <dd>
                Explicar possibilidades, limites e etapas de cada projeto.
              </dd>
            </div>
            <div>
              <dt>Proximidade</dt>
              <dd>Ouvir a rotina de quem vai usar a solução.</dd>
            </div>
            <div>
              <dt>Responsabilidade</dt>
              <dd>Tratar informações e decisões técnicas com cuidado.</dd>
            </div>
            <div>
              <dt>Utilidade</dt>
              <dd>Priorizar o que resolve um problema concreto.</dd>
            </div>
            <div>
              <dt>Evolução</dt>
              <dd>Aprender com o uso e aprimorar o que foi construído.</dd>
            </div>
          </dl>
        </article>
      </section>
      <section className={`${styles.container} ${about.teamIntro}`}>
        <p className={styles.eyebrow}>Nossa equipe</p>
        <h2>Duas trajetórias, o mesmo compromisso com a sua empresa.</h2>
        <p>
          Kyle e Nicolas são sócios e bacharéis em Engenharia de Software.
          Unimos habilidades técnicas de desenvolvimento à experiência com
          processos de negócio para construir soluções úteis, bem estruturadas e
          alinhadas à rotina de cada cliente.
        </p>
      </section>

      <section
        className={`${styles.container} ${about.personal} ${about.partner}`}
        aria-labelledby="kyle-title"
      >
        <div className={about.portrait}>
          <Image
            src="/images/team/kyle-teixeira.jpeg"
            alt="Kyle Teixeira, sócio da KAVERN"
            width={1254}
            height={1254}
            sizes="(max-width: 800px) min(100vw - 40px, 440px), 434px"
          />
        </div>
        <div>
          <p className={styles.eyebrow}>Sócio · Engenharia de Software</p>
          <h2 id="kyle-title">Conheça o Kyle Teixeira.</h2>
          <p>
            Kyle é bacharel em Engenharia de Software, com experiência em
            desenvolvimento web e automação de processos. Na From China Company,
            desenvolveu um portal B2B em Ruby on Rails para centralizar
            informações comerciais, financeiras e logísticas de importações.
          </p>
          <p>
            O projeto reuniu integrações com a API do Monday.com, PostgreSQL e
            processamento assíncrono com Sidekiq, além de regras financeiras e
            controle de acesso por empresa. Sua atuação anterior em comércio
            exterior contribui para transformar processos operacionais em
            soluções de software.
          </p>
          <p>
            Também atuou na manutenção e evolução de sistemas com PHP, MySQL e
            JavaScript na Sitcon, participando do levantamento de requisitos,
            testes e suporte aos usuários.
          </p>
          <nav
            className={about.socials}
            aria-label="Contato e redes sociais de Kyle"
          >
            <a
              href={companyConfig.kyleWhatsappHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp <span aria-hidden="true">↗</span>
            </a>
            <a
              href={companyConfig.kyleLinkedinHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              LinkedIn <span aria-hidden="true">↗</span>
            </a>
          </nav>
        </div>
      </section>
      <section
        className={`${styles.container} ${about.personal}`}
        aria-labelledby="nicolas-title"
      >
        <div className={about.portrait}>
          <Image
            src="/images/team/nicolas-black-tie.png"
            alt="Nicolas usando blazer e gravata pretos"
            width={1182}
            height={1330}
            sizes="(max-width: 800px) min(100vw - 40px, 440px), 434px"
          />
        </div>
        <div>
          <p className={styles.eyebrow}>Sócio · Engenharia de Software</p>
          <h2 id="nicolas-title">Conheça o Nicolas.</h2>
          <p>
            Nicolas é bacharel em Engenharia de Software, com foco em
            desenvolvimento backend, APIs e automação de processos. Trabalha com
            Node.js, TypeScript e Python para conectar sistemas e organizar
            fluxos de informação.
          </p>
          <p>
            Na Memocash, desenvolveu soluções backend com Node.js e TypeScript,
            integrando APIs, filas de mensagens no Azure Service Bus e envio de
            mensagens pelo WhatsApp. O trabalho incluiu processamento
            assíncrono, tratamento de falhas e monitoramento para acompanhar as
            operações e tornar as integrações mais confiáveis.
          </p>
          <p>
            Também tem experiência em gestão de projetos e análise de sistemas
            na CENIBRA, além de desenvolvimento mobile com Flutter. Essa
            vivência aproxima as decisões técnicas das necessidades de quem
            utiliza o sistema.
          </p>

          <p>
            Conheça seu perfil profissional no LinkedIn ou fale diretamente com
            Nicolas pelo WhatsApp.
          </p>
          <nav
            className={about.socials}
            aria-label="Contato e redes sociais de Nicolas"
          >
            <a
              href={companyConfig.whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp <span aria-hidden="true">↗</span>
            </a>
            <a
              href={companyConfig.linkedinHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              LinkedIn <span aria-hidden="true">↗</span>
            </a>
          </nav>
        </div>
      </section>
      <CTASection
        title="Vamos conversar sobre sua empresa?"
        description="Conte para a nossa equipe o que você gostaria de melhorar. O próximo passo começa por aí."
        actionLabel="Conversar com a equipe"
      />
    </MarketingShell>
  );
}
