import Link from 'next/link';

import { MarketingShell } from '../../src/components/marketing';
import legal from '../../src/components/marketing/legal.module.css';
import styles from '../../src/components/marketing/marketing.module.css';
import { companyConfig } from '../../src/config/marketing';
import { marketingMetadata } from '../../src/config/marketing-metadata';

export const metadata = marketingMetadata({
  title: 'Legal — Diretrizes, segurança e privacidade',
  description:
    'Informações sobre o uso do site institucional, contratação de serviços, segurança e privacidade.',
});

export default function LegalPage() {
  return (
    <MarketingShell>
      <div className={`${styles.container} ${legal.legalPage}`}>
        <p className={styles.eyebrow}>Transparência</p>
        <h1>Legal</h1>
        <p className={legal.intro}>
          Diretrizes para navegar pelo site, conhecer nossos serviços e
          conversar com a equipe com segurança.
        </p>
        <nav className={legal.legalNav} aria-label="Seções legais">
          <a href="#diretrizes">Diretrizes de uso</a>
          <a href="#informacoes-legais">Informações legais</a>
          <a href="#seguranca">Segurança</a>
          <a href="#privacidade">Privacidade</a>
        </nav>
        <section id="diretrizes">
          <h2>Diretrizes de uso</h2>
          <p>
            Este site apresenta serviços de criação de sites, sistemas e
            automações. As descrições e demonstrações ajudam a entender as
            possibilidades de cada solução. Recursos, integrações, prazos e
            valores de um projeto dependem da proposta e do contrato acordados
            entre as partes.
          </p>
          <p>
            Ao entrar em contato, compartilhe apenas informações que você tem
            autorização para fornecer. Não utilize os canais para enviar
            conteúdo ilegal, mensagens abusivas, arquivos maliciosos ou dados de
            terceiros sem uma justificativa adequada.
          </p>
        </section>
        <section id="informacoes-legais">
          <h2>Informações legais</h2>
          <p>
            O site institucional é apresentado sob a identificação{' '}
            {companyConfig.brandName}. A identificação da parte contratante, as
            responsabilidades, o escopo, as condições de pagamento, o suporte e
            os direitos sobre as entregas devem constar da documentação de cada
            contratação.
          </p>
          <p>
            Solicitar uma conversa ou navegar pelo catálogo não gera contratação
            automática. Exemplos visuais não representam garantia de resultado
            ou disponibilidade de todos os recursos para qualquer projeto.
          </p>
          <p>
            Marcas de ferramentas e plataformas citadas pertencem aos
            respectivos titulares. A referência a uma integração não implica
            parceria ou endosso dessas empresas.
          </p>
        </section>
        <section id="seguranca">
          <h2>Segurança</h2>
          <p>
            Na conversa inicial, não envie senhas, códigos de autenticação,
            chaves de API, dados bancários completos ou documentos sensíveis. Se
            algum acesso for necessário durante um projeto, combine previamente
            com a equipe o canal e as permissões adequadas.
          </p>
          <p>
            Confira o destinatário antes de enviar informações ou efetuar
            pagamentos. Links externos, incluindo o WhatsApp, abrem serviços de
            terceiros e seguem também as regras dessas plataformas.
          </p>
          <p>
            Controles de acesso, cópias de segurança, retenção de dados e
            responsabilidades operacionais precisam ser definidos conforme o
            escopo de cada solução. Esta página não constitui certificação de
            segurança nem promessa de ausência de incidentes.
          </p>
        </section>
        <section id="privacidade">
          <h2>Privacidade</h2>
          <h3>Navegação e contato</h3>
          <p>
            O site utiliza armazenamento local do navegador para lembrar a
            preferência de tema claro ou escuro. Você pode remover essa
            preferência nas configurações do navegador.
          </p>
          <p>
            Se você optar pelo contato via WhatsApp, as informações que enviar,
            como nome, telefone e descrição da necessidade, ficam disponíveis
            nessa conversa. Evite incluir dados pessoais desnecessários. O
            tratamento realizado pelo próprio WhatsApp está sujeito à política
            de privacidade da plataforma.
          </p>
          <h3>Informações sobre o tratamento</h3>
          <p>
            Antes de fornecer dados para uma contratação, solicite a
            identificação do responsável pelo tratamento, as finalidades, a base
            legal, os destinatários e o período de conservação aplicáveis. As
            condições dependem da relação de atendimento e do serviço
            contratado; esta página trata da navegação institucional.
          </p>
          <h3>Seus direitos</h3>
          <p>
            A LGPD prevê direitos como confirmação do tratamento, acesso e
            correção de dados. Eliminação, portabilidade e revogação do
            consentimento se aplicam conforme os requisitos e limites legais.
            Para entender esses direitos, consulte as{' '}
            <a
              href="https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados-1/direito-dos-titulares"
              target="_blank"
              rel="noopener noreferrer"
            >
              orientações da ANPD
            </a>
            .
          </p>
          <p>
            Para dúvidas sobre informações compartilhadas com a equipe, utilize
            o <Link href="/#contato">canal de contato institucional</Link> e
            informe que sua solicitação trata de privacidade.
          </p>
        </section>
        <Link href="/">← Voltar ao início</Link>
      </div>
    </MarketingShell>
  );
}
