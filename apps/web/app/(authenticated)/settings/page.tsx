'use client';

import { type FormEvent, useEffect, useState } from 'react';

import { api, jsonBody } from '../../../src/lib/api';

type Service = {
  id: string;
  name: string;
  description?: string | null;
  isActive: boolean;
  qualificationFields?: string[] | null;
  requiresMeeting: boolean;
  meetingDurationMinutes: number;
  meetingLeadTimeHours: number;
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
  const [services, setServices] = useState<Service[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [sequences, setSequences] = useState<Sequence[]>([]);
  const [organization, setOrganization] = useState<OrganizationSettings | null>(
    null,
  );
  const [error, setError] = useState('');

  async function load() {
    const [nextServices, nextTemplates, nextSequences, nextOrganization] =
      await Promise.all([
        api<Service[]>('/services'),
        api<Template[]>('/message-templates'),
        api<Sequence[]>('/follow-up-sequences'),
        api<OrganizationSettings>('/organization-settings'),
      ]);
    setServices(nextServices);
    setTemplates(nextTemplates);
    setSequences(nextSequences);
    setOrganization(nextOrganization);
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
      qualificationFields: data.getAll('qualificationFields').map(String),
      requiresMeeting: data.get('requiresMeeting') === 'on',
      meetingDurationMinutes: Number(data.get('meetingDurationMinutes')),
      meetingLeadTimeHours: Number(data.get('meetingLeadTimeHours')),
    });
    form.reset();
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
            <button className="primary-button" type="submit">
              Salvar horários
            </button>
          </form>
        </article>
        <article className="panel">
          <h2>Serviços</h2>
          <div className="setting-list">
            {services.map((service) => (
              <div key={service.id}>
                <span>
                  <strong>{service.name}</strong>
                  <small>
                    {service.description ?? 'Sem descrição'} ·{' '}
                    {service.qualificationFields?.length ?? 0} perguntas
                    {service.requiresMeeting
                      ? ` · reunião de ${service.meetingDurationMinutes} min`
                      : ''}
                  </small>
                </span>
                <span className={service.isActive ? 'badge' : 'badge danger'}>
                  {service.isActive ? 'Ativo' : 'Inativo'}
                </span>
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
            <button className="primary-button" type="submit">
              Adicionar serviço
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
