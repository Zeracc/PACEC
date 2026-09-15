'use client';

import { type FormEvent, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';

type Service = {
  id: string;
  name: string;
  description?: string | null;
  processType: 'GENERAL' | 'ABERTURA_DE_EMPRESA';
  isActive: boolean;
  qualificationFields?: string[] | null;
  requiresMeeting: boolean;
  meetingDurationMinutes: number;
  meetingLeadTimeHours: number;
  prices?: Array<{
    id: string;
    version: number;
    amountInCents: number;
    setupFeeInCents: number;
    billingCycle: 'ONE_TIME' | 'MONTHLY';
  }>;
  documentRequirements?: Array<{
    id: string;
    code: string;
    name: string;
    description?: string | null;
    isRequired: boolean;
    ocrEnabled: boolean;
    acceptedMimeTypes?: string[] | null;
    position: number;
  }>;
};
type Template = {
  id: string;
  code: string;
  version: number;
  content: string;
  isActive: boolean;
};
type Sequence = {
  id: string;
  name: string;
  isActive: boolean;
  steps: Array<{
    id: string;
    position: number;
    delayMinutes: number;
    templateCode: string;
  }>;
};
type OrganizationSettings = {
  name: string;
  timezone: string;
  businessHours?: Record<string, [string, string]> | null;
  postClosingFollowUpsEnabled: boolean;
  postClosingFollowUpSettings?: Record<string, number> | null;
};
type WhatsAppInstanceQuality = {
  id: string;
  displayName: string;
  phoneNumber?: string | null;
  provider: string;
  connectionStatus: string;
  isActive: boolean;
  qualityCircuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  qualityCircuitReason?: string | null;
  qualityCircuitOpenedAt?: string | null;
  quality?: {
    consecutiveFailures: number;
    outboundMessages: number;
    failedMessages: number;
    contactedRecipients: number;
    optedOutRecipients: number;
  } | null;
};

const qualificationFieldOptions = [
  ['activity', 'Atividade principal'],
  ['cityState', 'Cidade e estado'],
  ['monthlyRevenue', 'Faturamento estimado'],
  ['partners', 'Quantidade de sócios'],
  ['hasEmployees', 'Existência de funcionários'],
  ['deadline', 'Data desejada (serviços sem agendamento)'],
  ['notes', 'Observações'],
] as const;

export default function SettingsPage() {
  const currentUser = useCurrentUser();
  const canManageSettings = ['OWNER', 'ADMIN'].includes(currentUser.role);
  const [services, setServices] = useState<Service[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [sequences, setSequences] = useState<Sequence[]>([]);
  const [organization, setOrganization] = useState<OrganizationSettings | null>(
    null,
  );
  const [whatsappInstances, setWhatsappInstances] = useState<
    WhatsAppInstanceQuality[]
  >([]);
  const [error, setError] = useState('');
  const [whatsappProvider, setWhatsappProvider] = useState<
    'UAZAPI' | 'META_CLOUD'
  >('META_CLOUD');

  async function load() {
    const [
      nextServices,
      nextTemplates,
      nextSequences,
      nextOrganization,
      nextWhatsappInstances,
    ] = await Promise.all([
      api<Service[]>('/services'),
      api<Template[]>('/message-templates'),
      api<Sequence[]>('/follow-up-sequences'),
      api<OrganizationSettings>('/organization-settings'),
      api<WhatsAppInstanceQuality[]>('/whatsapp-instances'),
    ]);
    setServices(nextServices);
    setTemplates(nextTemplates);
    setSequences(nextSequences);
    setOrganization(nextOrganization);
    setWhatsappInstances(nextWhatsappInstances);
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, []);

  async function createService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await mutate('/services', {
      name: data.get('name'),
      description: data.get('description'),
      processType: data.get('processType'),
      qualificationFields: data.getAll('qualificationFields').map(String),
      requiresMeeting: data.get('requiresMeeting') === 'on',
      meetingDurationMinutes: Number(data.get('meetingDurationMinutes')),
      meetingLeadTimeHours: Number(data.get('meetingLeadTimeHours')),
      amountInCents: moneyToCents(data.get('amount')),
      setupFeeInCents: moneyToCents(data.get('setupFee')),
      billingCycle: data.get('billingCycle'),
    });
    form.reset();
  }

  async function updatePrice(
    event: FormEvent<HTMLFormElement>,
    serviceId: string,
  ) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await mutate(`/services/${serviceId}/prices`, {
      amountInCents: moneyToCents(data.get('amount')),
      setupFeeInCents: moneyToCents(data.get('setupFee')),
      billingCycle: data.get('billingCycle'),
    });
  }

  async function updateServiceFlow(
    event: FormEvent<HTMLFormElement>,
    serviceId: string,
  ) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await mutate(
      `/services/${serviceId}`,
      { processType: data.get('processType') },
      'PATCH',
    );
  }

  async function createDocumentRequirement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const serviceId = String(data.get('serviceId'));
    const isTextField = data.get('inputMode') === 'TEXT';
    await mutate(`/services/${serviceId}/document-requirements`, {
      code: data.get('code'),
      name: data.get('name'),
      description: data.get('description'),
      isRequired: data.get('isRequired') === 'on',
      ocrEnabled: !isTextField && data.get('ocrEnabled') === 'on',
      acceptedMimeTypes: isTextField
        ? []
        : data.getAll('acceptedMimeTypes').map(String),
      position: Number(data.get('position')),
    });
    form.reset();
  }

  async function deactivateDocumentRequirement(id: string) {
    await mutate(
      `/service-document-requirements/${id}`,
      { isActive: false },
      'PATCH',
    );
  }

  async function createTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const variables = String(data.get('variables') ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    await mutate('/message-templates', {
      code: data.get('code'),
      content: data.get('content'),
      variables,
      isDefault: true,
    });
    form.reset();
  }

  async function createSequence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await mutate('/follow-up-sequences', {
      name: data.get('name'),
      steps: [
        {
          position: 1,
          delayMinutes: Number(data.get('delay1')),
          templateCode: data.get('template1'),
        },
        {
          position: 2,
          delayMinutes: Number(data.get('delay2')),
          templateCode: data.get('template2'),
        },
        {
          position: 3,
          delayMinutes: Number(data.get('delay3')),
          templateCode: data.get('template3'),
        },
      ],
    });
    form.reset();
  }

  async function updateOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const start = String(data.get('start'));
    const end = String(data.get('end'));
    await mutate(
      '/organization-settings',
      {
        timezone: data.get('timezone'),
        businessHours: {
          monday: [start, end],
          tuesday: [start, end],
          wednesday: [start, end],
          thursday: [start, end],
          friday: [start, end],
        },
        postClosingFollowUpsEnabled: data.get('postClosingEnabled') === 'on',
        postClosingFollowUpSettings: {
          PROPOSAL_PENDING: Number(data.get('proposalDelay')),
          PAYMENT_PENDING: Number(data.get('paymentDelay')),
          DOCUMENT_PENDING: Number(data.get('documentDelay')),
        },
      },
      'PATCH',
    );
  }

  async function mutate(
    path: string,
    body: unknown,
    method: 'POST' | 'PATCH' = 'POST',
  ) {
    setError('');
    try {
      await api(path, { method, ...jsonBody(body) });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao salvar.');
    }
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Administração</p>
          <h1>Configurações</h1>
          <p>Serviços, mensagens e cadências da sua organização.</p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="settings-grid">
        <article className="panel full-span">
          <h2>Organização</h2>
          <form className="form-row" onSubmit={updateOrganization}>
            <label>
              Fuso horário
              <input
                defaultValue={organization?.timezone}
                name="timezone"
                placeholder="America/Sao_Paulo"
                required
              />
            </label>
            <label>
              Início do atendimento
              <input
                defaultValue={
                  organization?.businessHours?.monday?.[0] ?? '08:00'
                }
                name="start"
                required
                type="time"
              />
            </label>
            <label>
              Fim do atendimento
              <input
                defaultValue={
                  organization?.businessHours?.monday?.[1] ?? '18:00'
                }
                name="end"
                required
                type="time"
              />
            </label>
            <label>
              Follow-ups pós-fechamento
              <input
                defaultChecked={
                  organization?.postClosingFollowUpsEnabled ?? true
                }
                name="postClosingEnabled"
                type="checkbox"
              />
            </label>
            <label>
              Proposta pendente (min)
              <input
                defaultValue={
                  organization?.postClosingFollowUpSettings?.PROPOSAL_PENDING ??
                  2880
                }
                min={15}
                name="proposalDelay"
                type="number"
              />
            </label>
            <label>
              Pagamento pendente (min)
              <input
                defaultValue={
                  organization?.postClosingFollowUpSettings?.PAYMENT_PENDING ??
                  2880
                }
                min={15}
                name="paymentDelay"
                type="number"
              />
            </label>
            <label>
              Documento pendente (min)
              <input
                defaultValue={
                  organization?.postClosingFollowUpSettings?.DOCUMENT_PENDING ??
                  2880
                }
                min={15}
                name="documentDelay"
                type="number"
              />
            </label>
            <button className="primary-button" type="submit">
              Salvar horários
            </button>
          </form>
        </article>
        {canManageSettings && (
          <article className="panel full-span">
            <h2>Conectar WhatsApp</h2>
            <p className="muted">
              A conexão pertence a este escritório e também será usada pelo
              PACEC Jud. O token é armazenado criptografado.
            </p>
            <form
              className="form-row"
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const data = new FormData(form);
                void mutate('/whatsapp-instances', {
                  provider: whatsappProvider,
                  displayName: data.get('displayName'),
                  externalInstanceId: data.get('externalInstanceId'),
                  accessToken: data.get('accessToken'),
                  ...(whatsappProvider === 'UAZAPI'
                    ? {
                        webhookSecret: data.get('webhookSecret'),
                        uazapiBaseUrl: data.get('uazapiBaseUrl'),
                      }
                    : {
                        metaWabaId: data.get('metaWabaId'),
                        metaApiVersion: data.get('metaApiVersion'),
                        metaJudicialTemplateName: data.get(
                          'metaJudicialTemplateName',
                        ),
                        metaJudicialTemplateLanguage: data.get(
                          'metaJudicialTemplateLanguage',
                        ),
                      }),
                }).then(() => form.reset());
              }}
            >
              <label>
                Provedor
                <select
                  value={whatsappProvider}
                  onChange={(event) =>
                    setWhatsappProvider(
                      event.target.value as 'UAZAPI' | 'META_CLOUD',
                    )
                  }
                >
                  <option value="META_CLOUD">API oficial da Meta</option>
                  <option value="UAZAPI">UAZAPI</option>
                </select>
              </label>
              <label>
                Nome da conexão
                <input name="displayName" required />
              </label>
              <label>
                {whatsappProvider === 'META_CLOUD'
                  ? 'Phone Number ID'
                  : 'ID da instância'}
                <input name="externalInstanceId" required />
              </label>
              <label>
                Token de acesso
                <input
                  autoComplete="new-password"
                  name="accessToken"
                  type="password"
                  required
                />
              </label>
              {whatsappProvider === 'UAZAPI' ? (
                <>
                  <label>
                    URL base da UAZAPI
                    <input
                      name="uazapiBaseUrl"
                      placeholder="https://sua-instancia.uazapi.com"
                      type="url"
                      required
                    />
                  </label>
                  <label>
                    Segredo do webhook
                    <input
                      autoComplete="new-password"
                      minLength={16}
                      name="webhookSecret"
                      pattern="[A-Za-z0-9_-]+"
                      type="password"
                      required
                    />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    WhatsApp Business Account ID
                    <input name="metaWabaId" required />
                  </label>
                  <label>
                    Versão da Graph API
                    <input
                      defaultValue="v25.0"
                      name="metaApiVersion"
                      pattern="v[0-9]+\.[0-9]+"
                      required
                    />
                  </label>
                  <label>
                    Template jurídico fora de 24 horas (opcional)
                    <input name="metaJudicialTemplateName" />
                  </label>
                  <label>
                    Idioma do template
                    <input
                      defaultValue="pt_BR"
                      name="metaJudicialTemplateLanguage"
                    />
                  </label>
                </>
              )}
              <button className="primary-button" type="submit">
                Salvar conexão
              </button>
            </form>
          </article>
        )}
        <article className="panel full-span">
          <h2>Segurança do WhatsApp</h2>
          <p className="muted">
            Envios exigem opt-in ativo e uma mensagem recebida nas últimas 24
            horas. O circuito pausa automaticamente a instância quando a
            qualidade cai.
          </p>
          <div className="setting-list">
            {whatsappInstances.map((instance) => (
              <div className="service-setting" key={instance.id}>
                <span>
                  <strong>{instance.displayName}</strong>
                  <small>
                    {instance.provider} ·{' '}
                    {instance.phoneNumber ?? 'número não informado'} · conexão{' '}
                    {instance.connectionStatus}
                  </small>
                  <small>
                    {instance.quality?.outboundMessages ?? 0} envios ·{' '}
                    {instance.quality?.failedMessages ?? 0} falhas ·{' '}
                    {instance.quality?.optedOutRecipients ?? 0} opt-outs
                  </small>
                </span>
                <div className="service-price-actions">
                  <span
                    className={
                      instance.qualityCircuitState === 'CLOSED'
                        ? 'badge'
                        : 'badge danger'
                    }
                  >
                    {instance.qualityCircuitState}
                  </span>
                  {canManageSettings &&
                    instance.qualityCircuitState !== 'CLOSED' && (
                      <form
                        className="compact-price-form"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const data = new FormData(event.currentTarget);
                          void mutate(
                            `/whatsapp-instances/${instance.id}/circuit/reset`,
                            { reason: data.get('reason') },
                          );
                        }}
                      >
                        <input
                          aria-label="Motivo do reset"
                          minLength={5}
                          name="reason"
                          placeholder="Motivo do reset"
                          required
                        />
                        <button className="secondary-button" type="submit">
                          Reabrir após revisão
                        </button>
                      </form>
                    )}
                </div>
              </div>
            ))}
            {!whatsappInstances.length && (
              <p className="muted">Nenhuma instância configurada.</p>
            )}
          </div>
        </article>
        <article className="panel">
          <h2>Serviços</h2>
          <div className="setting-list">
            {services.map((service) => (
              <div
                className="service-setting service-setting-service"
                key={service.id}
              >
                <div className="service-setting-copy">
                  <strong>{service.name}</strong>
                  <small>
                    {service.description ?? 'Sem descrição'} ·{' '}
                    {service.processType === 'ABERTURA_DE_EMPRESA'
                      ? 'fluxo de abertura'
                      : 'fluxo geral'}
                    {' · '}
                    {service.qualificationFields?.length ?? 0} perguntas
                    {service.requiresMeeting
                      ? ` · reunião de ${service.meetingDurationMinutes} min`
                      : ''}
                    {service.prices?.[0]
                      ? ` · ${formatMoney(service.prices[0].amountInCents)}${service.prices[0].billingCycle === 'MONTHLY' ? '/mês' : ''}`
                      : ' · sem preço'}
                  </small>
                </div>
                <div className="service-price-actions">
                  <span className={service.isActive ? 'badge' : 'badge danger'}>
                    {service.isActive ? 'Ativo' : 'Inativo'}
                  </span>
                  <form
                    className="compact-price-form"
                    onSubmit={(event) =>
                      void updateServiceFlow(event, service.id)
                    }
                  >
                    <select
                      aria-label={`Fluxo operacional de ${service.name}`}
                      defaultValue={service.processType}
                      name="processType"
                    >
                      <option value="GENERAL">Fluxo geral</option>
                      <option value="ABERTURA_DE_EMPRESA">
                        Abertura de empresa
                      </option>
                    </select>
                    <button className="secondary-button" type="submit">
                      Salvar fluxo
                    </button>
                  </form>
                  <form
                    className="compact-price-form"
                    onSubmit={(event) => void updatePrice(event, service.id)}
                  >
                    <input
                      aria-label={`Novo preço de ${service.name}`}
                      defaultValue={
                        service.prices?.[0]
                          ? (service.prices[0].amountInCents / 100).toFixed(2)
                          : ''
                      }
                      inputMode="decimal"
                      name="amount"
                      placeholder="Valor"
                      required
                    />
                    <input
                      aria-label={`Taxa inicial de ${service.name}`}
                      defaultValue={
                        service.prices?.[0]
                          ? (service.prices[0].setupFeeInCents / 100).toFixed(2)
                          : '0.00'
                      }
                      inputMode="decimal"
                      name="setupFee"
                      placeholder="Taxa inicial"
                      required
                    />
                    <select
                      defaultValue={
                        service.prices?.[0]?.billingCycle ?? 'ONE_TIME'
                      }
                      name="billingCycle"
                    >
                      <option value="ONE_TIME">Único</option>
                      <option value="MONTHLY">Mensal</option>
                    </select>
                    <button className="secondary-button" type="submit">
                      Salvar preço
                    </button>
                  </form>
                </div>
              </div>
            ))}
          </div>
          <form className="grid section-gap" onSubmit={createService}>
            <label>
              Nome
              <input name="name" required />
            </label>
            <label>
              Descrição
              <textarea name="description" rows={2} />
            </label>
            <label>
              Fluxo operacional
              <select defaultValue="GENERAL" name="processType">
                <option value="GENERAL">Fluxo geral</option>
                <option value="ABERTURA_DE_EMPRESA">Abertura de empresa</option>
              </select>
              <small>
                O fluxo geral inicia o serviço em andamento. A abertura usa as
                etapas e o checklist padrão de constituição de empresa.
              </small>
            </label>
            <fieldset>
              <legend>Dados coletados no WhatsApp</legend>
              <div className="checkbox-grid">
                {qualificationFieldOptions.map(([value, label]) => (
                  <label className="checkbox-row" key={value}>
                    <input
                      defaultChecked
                      name="qualificationFields"
                      type="checkbox"
                      value={value}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="checkbox-row">
              <input name="requiresMeeting" type="checkbox" />
              Exigir reunião para concluir
            </label>
            <div className="form-row">
              <label>
                Duração da reunião (min)
                <input
                  defaultValue={60}
                  max={240}
                  min={15}
                  name="meetingDurationMinutes"
                  required
                  type="number"
                />
              </label>
              <label>
                Antecedência mínima (h)
                <input
                  defaultValue={2}
                  max={168}
                  min={0}
                  name="meetingLeadTimeHours"
                  required
                  type="number"
                />
              </label>
            </div>
            <fieldset>
              <legend>Condição comercial inicial</legend>
              <div className="form-row">
                <label>
                  Valor do serviço (R$)
                  <input
                    inputMode="decimal"
                    min="0"
                    name="amount"
                    placeholder="499,00"
                    required
                  />
                </label>
                <label>
                  Taxa inicial (R$)
                  <input
                    defaultValue="0"
                    inputMode="decimal"
                    min="0"
                    name="setupFee"
                    required
                  />
                </label>
                <label>
                  Cobrança
                  <select defaultValue="ONE_TIME" name="billingCycle">
                    <option value="ONE_TIME">Pagamento único</option>
                    <option value="MONTHLY">Mensalidade</option>
                  </select>
                </label>
              </div>
            </fieldset>
            <button className="primary-button" type="submit">
              Adicionar serviço
            </button>
          </form>
        </article>
        <article className="panel full-span">
          <h2>Checklists documentais</h2>
          <p className="muted">
            Defina as cópias de documentos e os dados em texto esperados no
            onboarding de cada serviço. Habilite OCR somente nos documentos.
          </p>
          <div className="document-requirement-grid section-gap">
            {services.map((service) => (
              <section className="requirement-group" key={service.id}>
                <h3>{service.name}</h3>
                {!service.documentRequirements?.length ? (
                  <p className="muted">Nenhum item configurado.</p>
                ) : (
                  service.documentRequirements.map((requirement) => (
                    <div className="requirement-row" key={requirement.id}>
                      <span>
                        <strong>{requirement.name}</strong>
                        <small>
                          {requirement.isRequired ? 'Obrigatório' : 'Opcional'}
                          {requirement.acceptedMimeTypes?.length === 0
                            ? ' · Resposta em texto'
                            : `${requirement.ocrEnabled ? ' · OCR habilitado' : ''} · ${requirement.acceptedMimeTypes?.join(', ') ?? 'formatos padrão'}`}
                        </small>
                      </span>
                      <button
                        className="secondary-button"
                        onClick={() =>
                          void deactivateDocumentRequirement(requirement.id)
                        }
                        type="button"
                      >
                        Desativar
                      </button>
                    </div>
                  ))
                )}
              </section>
            ))}
          </div>
          <form
            className="grid requirement-form section-gap"
            onSubmit={createDocumentRequirement}
          >
            <label>
              Serviço
              <select name="serviceId" required>
                <option value="">Selecione</option>
                {services.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Código estável
              <input
                name="code"
                pattern="[a-z0-9_]{2,50}"
                placeholder="contrato_social"
                required
              />
            </label>
            <label>
              Nome visível
              <input name="name" placeholder="Contrato social" required />
            </label>
            <label>
              Ordem
              <input defaultValue={0} min={0} name="position" type="number" />
            </label>
            <label className="requirement-description">
              Instruções para o cliente
              <textarea name="description" rows={2} />
            </label>
            <label>
              Tipo de item
              <select defaultValue="DOCUMENT" name="inputMode">
                <option value="DOCUMENT">Cópia de documento</option>
                <option value="TEXT">Resposta em texto</option>
              </select>
            </label>
            <fieldset className="requirement-formats">
              <legend>Formatos aceitos</legend>
              <div className="checkbox-grid">
                {[
                  ['application/pdf', 'PDF'],
                  ['image/jpeg', 'JPEG'],
                  ['image/png', 'PNG'],
                  ['image/webp', 'WebP'],
                ].map(([value, label]) => (
                  <label className="checkbox-row" key={value}>
                    <input
                      defaultChecked
                      name="acceptedMimeTypes"
                      type="checkbox"
                      value={value}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="checkbox-row">
              <input defaultChecked name="isRequired" type="checkbox" />
              Item obrigatório
            </label>
            <label className="checkbox-row">
              <input name="ocrEnabled" type="checkbox" />
              Habilitar OCR
            </label>
            <button className="primary-button" type="submit">
              Adicionar ao checklist
            </button>
          </form>
        </article>
        <article className="panel">
          <h2>Templates</h2>
          <div className="setting-list">
            {templates.map((template) => (
              <div key={template.id}>
                <span>
                  <strong>{template.code}</strong>
                  <small>
                    v{template.version} · {template.content}
                  </small>
                </span>
              </div>
            ))}
          </div>
          <form className="grid section-gap" onSubmit={createTemplate}>
            <label>
              Código
              <input name="code" pattern="[a-z0-9_]+" required />
            </label>
            <label>
              Mensagem
              <textarea name="content" required rows={3} />
            </label>
            <label>
              Variáveis, separadas por vírgula
              <input name="variables" placeholder="nome, servico" />
            </label>
            <button className="primary-button" type="submit">
              Criar versão
            </button>
          </form>
        </article>
        <article className="panel full-span">
          <h2>Sequências de follow-up</h2>
          <div className="setting-list">
            {sequences.map((sequence) => (
              <div key={sequence.id}>
                <span>
                  <strong>{sequence.name}</strong>
                  <small>
                    {sequence.steps
                      .map(
                        (step) =>
                          `${step.delayMinutes} min · ${step.templateCode}`,
                      )
                      .join(' → ')}
                  </small>
                </span>
                <span className={sequence.isActive ? 'badge' : 'badge danger'}>
                  {sequence.isActive ? 'Ativa' : 'Inativa'}
                </span>
              </div>
            ))}
          </div>
          <form className="sequence-form section-gap" onSubmit={createSequence}>
            <label>
              Nome da sequência
              <input name="name" required />
            </label>
            {[1, 2, 3].map((position) => (
              <fieldset key={position}>
                <legend>Follow-up {position}</legend>
                <label>
                  Intervalo (minutos)
                  <input
                    min={0}
                    name={`delay${position}`}
                    required
                    type="number"
                  />
                </label>
                <label>
                  Código do template
                  <input name={`template${position}`} required />
                </label>
              </fieldset>
            ))}
            <button className="primary-button" type="submit">
              Criar sequência
            </button>
          </form>
        </article>
      </section>
    </>
  );
}

function moneyToCents(value: FormDataEntryValue | null) {
  const normalized = String(value ?? '')
    .trim()
    .replace(/\s/g, '')
    .replace(/\.(?=\d{3}(?:\D|$))/g, '')
    .replace(',', '.');
  return Math.round(Number(normalized) * 100);
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value / 100);
}
