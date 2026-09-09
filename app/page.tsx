import {
  CTASection,
  FlagshipHero,
  MarketingShell,
  OperationsMockup,
  ProcessTimeline,
  ProductShowcase,
  SolutionsCatalog,
} from '../src/components/marketing';
import styles from '../src/components/marketing/marketing.module.css';
import {
  companyConfig,
  differentials,
  solutions,
  workProcess,
} from '../src/config/marketing';
import { marketingMetadata } from '../src/config/marketing-metadata';

export const metadata = marketingMetadata({
  title: 'Sites, sistemas e automações para empresas',
  description:
    'Criamos sites, sistemas e automações para empresas que querem melhorar sua presença na internet e organizar o trabalho do dia a dia.',
});

export default function HomePage() {
  return (
    <MarketingShell>
      <FlagshipHero />

      <section className={styles.section} id="solucoes">
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <h2>Soluções para o dia a dia da sua empresa.</h2>
            <p>
              Criamos sites, sistemas e automações para empresas que querem
              melhorar sua presença na internet e organizar o trabalho do dia a
              dia.
            </p>
          </header>
          <SolutionsCatalog solutions={solutions} />
        </div>
      </section>

      <ProductShowcase
        action={{
          label: 'Conhecer o PACEC',
          href: companyConfig.whatsappHref,
        }}
        description="Organize em um painel os contatos recebidos pelo WhatsApp, acompanhe a etapa de cada atendimento, agende reuniões e utilize respostas predefinidas."
        eyebrow="PACEC"
        features={[
          'Contatos do WhatsApp',
          'Etapas do atendimento',
          'Agendamento de reuniões',
          'Respostas predefinidas',
        ]}
        screen
        supportingText="Uma solução para consultar o histórico e identificar quem precisa de retorno. A versão atual é destinada a escritórios contábeis."
        title="PACEC: acompanhe cada contato, do primeiro atendimento ao próximo passo."
        visual={<OperationsMockup />}
      />

      <section className={styles.section} id="como-trabalhamos">
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Como trabalhamos</p>
            <h2>Primeiro, entendemos como sua empresa trabalha.</h2>
            <p>
              Conversamos sobre a sua rotina, identificamos o que precisa
              melhorar e definimos o que será desenvolvido. Você recebe uma
              proposta com escopo, etapas e prazo antes do início do projeto.
            </p>
          </header>
          <ProcessTimeline steps={workProcess} />
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionAlt}`}>
        <div className={styles.container}>
          <header className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Diferenciais</p>
            <h2>Um projeto definido a partir da realidade da sua empresa.</h2>
          </header>
          <div className={styles.differentialGrid}>
            {differentials.map((item, index) => (
              <article key={item}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <h3>{item}</h3>
              </article>
            ))}
          </div>
        </div>
      </section>

      <CTASection
        actionLabel="Conversar sobre minha necessidade"
        description="Pode ser a apresentação na internet, a organização do atendimento ou uma tarefa que toma tempo todos os dias. Conte sua necessidade para avaliarmos o próximo passo."
        title="O que você gostaria de melhorar na sua empresa?"
      />
    </MarketingShell>
  );
}
