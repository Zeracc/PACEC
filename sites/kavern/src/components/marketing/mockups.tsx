import styles from './marketing.module.css';

function MockupHeader({ label }: { label: string }) {
  return (
    <div className={styles.mockupHeader}>
      <span className={styles.windowDots} aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span>{label}</span>
      <small>Dados demonstrativos</small>
    </div>
  );
}

export function OperationsMockup() {
  return (
    <div
      aria-label="Painel demonstrativo com indicadores, funil e automações"
      className={`${styles.mockupWindow} ${styles.operationsMockup}`}
      role="img"
    >
      <MockupHeader label="Centro de operações" />
      <div className={styles.metricRow}>
        <div>
          <span>Leads ativos</span>
          <strong>184</strong>
          <small>+12 nesta semana</small>
        </div>
        <div>
          <span>Qualificados</span>
          <strong>68%</strong>
          <small>125 oportunidades</small>
        </div>
        <div>
          <span>Agendamentos</span>
          <strong>37</strong>
          <small>9 aguardando confirmação</small>
        </div>
      </div>
      <div className={styles.dashboardGrid}>
        <div className={styles.mockPanel}>
          <div className={styles.panelTitle}>
            <strong>Funil comercial</strong>
            <span>Ao vivo</span>
          </div>
          <div className={styles.funnelBars}>
            <div>
              <span>Entrada</span>
              <i style={{ width: '100%' }} />
              <b>184</b>
            </div>
            <div>
              <span>Qualificação</span>
              <i style={{ width: '72%' }} />
              <b>125</b>
            </div>
            <div>
              <span>Agenda</span>
              <i style={{ width: '44%' }} />
              <b>76</b>
            </div>
            <div>
              <span>Proposta</span>
              <i style={{ width: '28%' }} />
              <b>49</b>
            </div>
          </div>
        </div>
        <div className={styles.mockPanel}>
          <div className={styles.panelTitle}>
            <strong>Automações</strong>
            <span>4 ativas</span>
          </div>
          <div className={styles.automationList}>
            <div>
              <i />
              Qualificar novo contato <b>Ativa</b>
            </div>
            <div>
              <i />
              Confirmar agendamento <b>Ativa</b>
            </div>
            <div>
              <i />
              Solicitar documentos <b>Ativa</b>
            </div>
          </div>
        </div>
      </div>
      <div className={styles.integrationFlow}>
        {['WhatsApp', 'Qualificação', 'Agenda', 'Painel'].map((step, index) => (
          <div key={step}>
            <span>{String(index + 1).padStart(2, '0')}</span>
            <strong>{step}</strong>
          </div>
        ))}
      </div>
      <div className={styles.agentStatus}>
        <span className={styles.agentPulse} aria-hidden="true" />
        <div>
          <strong>Agente de IA</strong>
          <small>Consultou regras comerciais e encaminhou uma revisão</small>
        </div>
        <b>Registrado</b>
      </div>
    </div>
  );
}

export function AgentFlowMockup() {
  const nodes = [
    ['01', 'Cliente', 'Solicitação recebida'],
    ['02', 'Agente de IA', 'Contexto e regras aplicados'],
    ['03', 'Sistemas e dados', 'Consulta autorizada'],
    ['04', 'Ação registrada', 'Log e atualização'],
    ['05', 'Time humano', 'Exceção encaminhada'],
  ] as const;

  return (
    <div
      aria-label="Fluxo demonstrativo de um agente de IA conectado à operação"
      className={`${styles.mockupWindow} ${styles.agentFlow}`}
      role="img"
    >
      <MockupHeader label="Orquestração controlada" />
      <div className={styles.flowRail}>
        {nodes.map(([number, title, detail], index) => (
          <div className={styles.flowNode} key={title}>
            <span>{number}</span>
            <div>
              <strong>{title}</strong>
              <small>{detail}</small>
            </div>
            {index < nodes.length - 1 ? <i aria-hidden="true" /> : null}
          </div>
        ))}
      </div>
      <div className={styles.controlStrip}>
        <span>Permissão verificada</span>
        <span>Fonte registrada</span>
        <span>Revisão quando necessária</span>
      </div>
    </div>
  );
}

export function PacecMockup() {
  return (
    <div
      aria-label="Painel e conversa demonstrativos do PACEC"
      className={styles.pacecComposition}
      role="img"
    >
      <div className={`${styles.mockupWindow} ${styles.pacecDashboard}`}>
        <MockupHeader label="PACEC / Visão comercial" />
        <div className={styles.pacecMetrics}>
          <div>
            <span>Novos contatos</span>
            <strong>24</strong>
          </div>
          <div>
            <span>Em qualificação</span>
            <strong>18</strong>
          </div>
          <div>
            <span>Reuniões marcadas</span>
            <strong>09</strong>
          </div>
        </div>
        <div className={styles.pipelineColumns}>
          {[
            ['Entrada', '8', ['Nova empresa', 'Troca de contador']],
            ['Qualificação', '6', ['Serviços + folha', 'Comércio digital']],
            ['Agendado', '4', ['Reunião confirmada', 'Documentos pendentes']],
          ].map(([title, count, cards]) => (
            <div key={title as string}>
              <header>
                <strong>{title as string}</strong>
                <span>{count as string}</span>
              </header>
              {(cards as string[]).map((card) => (
                <p key={card}>
                  <i />
                  {card}
                  <small>Atualizado agora</small>
                </p>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className={styles.phoneMockup}>
        <div className={styles.phoneHeader}>
          <span>PC</span>
          <div>
            <strong>Atendimento PACEC</strong>
            <small>online</small>
          </div>
        </div>
        <div className={styles.phoneMessages}>
          <p>Olá. Quero entender como funciona a troca de contador.</p>
          <p className={styles.messageOutbound}>
            Posso organizar algumas informações antes de encaminhar você à
            equipe?
          </p>
          <p>Sim, pode seguir.</p>
          <p className={styles.messageOutbound}>
            Perfeito. Qual é o tipo da sua empresa?
          </p>
        </div>
        <div className={styles.phoneInput}>Mensagem</div>
        <small className={styles.mockLabel}>Conversa demonstrativa</small>
      </div>
    </div>
  );
}

export function ArchitectureMockup() {
  return (
    <div
      aria-label="Arquitetura demonstrativa de agente, regras, documentos e sistemas"
      className={`${styles.mockupWindow} ${styles.architectureMockup}`}
      role="img"
    >
      <MockupHeader label="Arquitetura de contexto" />
      <div className={styles.architectureCore}>
        <div className={styles.architectureCenter}>
          <span>Agente</span>
          <strong>Contexto operacional</strong>
          <small>
            Interpreta, consulta e executa dentro dos limites definidos
          </small>
        </div>
        {[
          ['Regras', 'Políticas e alçadas'],
          ['Documentos', 'Base autorizada'],
          ['Integrações', 'CRM, agenda e APIs'],
          ['Controles', 'Logs e validações'],
        ].map(([title, detail]) => (
          <div className={styles.satellite} key={title}>
            <span>{title}</span>
            <small>{detail}</small>
          </div>
        ))}
      </div>
      <div className={styles.safetyNote}>
        Ações sensíveis seguem permissões, limites e revisão humana.
      </div>
    </div>
  );
}
