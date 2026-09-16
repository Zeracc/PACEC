'use client';

import { type FormEvent, useEffect, useState } from 'react';

import { api, jsonBody } from '../../../src/lib/api';
import {
  type CatalogService,
  describeCatalogService,
  serviceDescriptionLimit,
  serviceNameLimit,
  validateCatalogService,
} from '../../../src/lib/catalog-service';

type Catalog = {
  businessHoursConfigured: boolean;
  services: CatalogService[];
};

type MenuOption = { id: string; title: string; description?: string };
type Preview = {
  office: string;
  timezone: string;
  scheduling: boolean;
  greeting: string;
  menu: MenuOption[];
  servicePrompt: string;
  services: MenuOption[];
  slots: {
    serviceId: string;
    serviceName: string;
    prompt: string;
    options: MenuOption[];
  }[];
};

export default function CatalogPage() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  async function load() {
    const [nextCatalog, nextPreview] = await Promise.all([
      api<Catalog>('/judicial-services'),
      api<Preview>('/judicial-services/preview'),
    ]);
    setCatalog(nextCatalog);
    setPreview(nextPreview);
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, []);

  async function mutate(
    path: string,
    body: unknown,
    method: 'POST' | 'PATCH',
    done: string,
  ) {
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await api(path, { method, ...jsonBody(body) });
      await load();
      setNotice(done);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao salvar.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Um único Salvar por linha grava também se o serviço aparece no WhatsApp:
  // separar as duas coisas fazia o Salvar parecer sem efeito.
  function readForm(form: HTMLFormElement) {
    const data = new FormData(form);
    return {
      name: String(data.get('name') ?? ''),
      description: String(data.get('description') ?? ''),
      meetingDurationMinutes: Number(data.get('meetingDurationMinutes')),
      meetingLeadTimeHours: Number(data.get('meetingLeadTimeHours')),
      isActive: data.get('isActive') === 'on',
    };
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = readForm(form);
    const invalid = validateCatalogService(input);
    if (invalid) {
      setError(invalid);
      setNotice('');
      return;
    }
    const added = await mutate(
      '/judicial-services',
      {
        ...input,
        name: input.name.trim(),
        description: input.description.trim(),
      },
      'POST',
      input.isActive
        ? `"${input.name.trim()}" foi adicionado e já aparece no WhatsApp.`
        : `"${input.name.trim()}" foi adicionado, fora do WhatsApp.`,
    );
    if (added) form.reset();
  }

  async function updateService(
    event: FormEvent<HTMLFormElement>,
    service: CatalogService,
  ) {
    event.preventDefault();
    const input = readForm(event.currentTarget);
    const invalid = validateCatalogService(input);
    if (invalid) {
      setError(invalid);
      setNotice('');
      return;
    }
    await mutate(
      `/judicial-services/${service.id}`,
      {
        ...input,
        name: input.name.trim(),
        description: input.description.trim(),
      },
      'PATCH',
      input.isActive
        ? `"${input.name.trim()}" está no WhatsApp.`
        : `"${input.name.trim()}" saiu do WhatsApp.`,
    );
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Administração do sistema</p>
          <h1>Catálogo de serviços</h1>
          <p>
            Serviços oferecidos no menu do WhatsApp. Quem escolhe um serviço vê
            os horários livres e agenda direto na Agenda do escritório.
          </p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      {notice && <p className="badge">{notice}</p>}
      {catalog && !catalog.businessHoursConfigured && (
        <p className="form-error">
          O horário de atendimento não está configurado em Configurações →
          Organização. Enquanto isso, o agendamento não aparece no WhatsApp.
        </p>
      )}
      <section className="settings-grid">
        <article className="panel full-span">
          <h2>Serviços</h2>
          <p className="muted">
            Marque <strong>No WhatsApp</strong> e clique em Salvar para o
            serviço entrar no menu. São no máximo 10 serviços por vez, e o nome
            é o título da opção, por isso cabem {serviceNameLimit} caracteres.
          </p>
          <div className="setting-list">
            {catalog?.services.map((service) => (
              <div
                className="service-setting service-setting-service"
                key={service.id}
              >
                <div className="service-setting-copy">
                  <strong>{service.name}</strong>
                  <small>{describeCatalogService(service)}</small>
                  {service.name.length > serviceNameLimit && (
                    <small className="form-error">
                      {service.name.length} caracteres: no WhatsApp aparece
                      cortado. Renomeie para até {serviceNameLimit}.
                    </small>
                  )}
                </div>
                <div className="service-price-actions">
                  <span className={service.isActive ? 'badge' : 'badge danger'}>
                    {service.isActive ? 'No WhatsApp' : 'Fora do WhatsApp'}
                  </span>
                  {/* A chave inclui o estado salvo: quando a lista recarrega,
                      o formulário remonta e os campos refletem o banco. */}
                  <form
                    className="compact-price-form"
                    key={`${service.id}:${service.isActive}`}
                    onSubmit={(event) => void updateService(event, service)}
                  >
                    <input
                      aria-label={`Nome de ${service.name}`}
                      defaultValue={service.name}
                      maxLength={serviceNameLimit}
                      name="name"
                      required
                    />
                    <input
                      aria-label={`Descrição de ${service.name}`}
                      defaultValue={service.description ?? ''}
                      maxLength={serviceDescriptionLimit}
                      name="description"
                      placeholder="Descrição curta"
                    />
                    <input
                      aria-label={`Duração de ${service.name}`}
                      defaultValue={service.meetingDurationMinutes}
                      max={240}
                      min={15}
                      name="meetingDurationMinutes"
                      required
                      type="number"
                    />
                    <input
                      aria-label={`Antecedência de ${service.name}`}
                      defaultValue={service.meetingLeadTimeHours}
                      max={168}
                      min={0}
                      name="meetingLeadTimeHours"
                      required
                      type="number"
                    />
                    <label className="checkbox-row">
                      <input
                        defaultChecked={service.isActive}
                        name="isActive"
                        type="checkbox"
                      />
                      No WhatsApp
                    </label>
                    <button
                      className="primary-button"
                      disabled={saving}
                      type="submit"
                    >
                      {saving ? 'Salvando…' : 'Salvar'}
                    </button>
                  </form>
                </div>
              </div>
            ))}
            {catalog && !catalog.services.length && (
              <p className="muted">Nenhum serviço cadastrado.</p>
            )}
          </div>
        </article>
        <article className="panel full-span">
          <h2>Novo serviço</h2>
          <form className="grid section-gap" onSubmit={create}>
            <label>
              Nome no menu
              <input
                maxLength={serviceNameLimit}
                name="name"
                placeholder="Consultoria jurídica"
                required
              />
              <small>Até {serviceNameLimit} caracteres.</small>
            </label>
            <label>
              Descrição curta
              <input
                maxLength={serviceDescriptionLimit}
                name="description"
                placeholder="Primeira conversa com o advogado"
              />
              <small>
                Até {serviceDescriptionLimit} caracteres, exibida abaixo do nome
                no WhatsApp.
              </small>
            </label>
            <div className="form-row">
              <label>
                Duração da reunião (min)
                <input
                  defaultValue={45}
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
                <small>
                  Tempo mínimo entre a escolha do cliente e o horário oferecido.
                </small>
              </label>
            </div>
            <label className="checkbox-row">
              <input defaultChecked name="isActive" type="checkbox" />
              Oferecer no WhatsApp assim que salvar
            </label>
            <button className="primary-button" disabled={saving} type="submit">
              {saving ? 'Salvando…' : 'Adicionar serviço'}
            </button>
          </form>
        </article>
        <article className="panel full-span">
          <h2>Prévia do WhatsApp</h2>
          <p className="muted">
            O que o cliente veria agora, montado pelo mesmo código que responde
            no WhatsApp. Nada é enviado, e a prévia se atualiza a cada serviço
            salvo.
          </p>
          {preview && !preview.scheduling && (
            <p className="form-error">
              O menu está sem a opção de agendamento. É preciso ao menos um
              serviço no WhatsApp e o horário de atendimento configurado.
            </p>
          )}
          <div className="setting-list">
            <div>
              <span>
                <strong>1. Cliente manda uma mensagem qualquer</strong>
                <small>{preview?.greeting}</small>
                <small>
                  Opções:{' '}
                  {preview?.menu.map((option) => option.title).join(' · ')}
                </small>
              </span>
            </div>
            {preview?.scheduling && (
              <div>
                <span>
                  <strong>2. Cliente toca em “Agendar consultoria”</strong>
                  <small>{preview.servicePrompt}</small>
                  {preview.services.map((option) => (
                    <small key={option.id}>
                      • {option.title}
                      {option.description ? ` — ${option.description}` : ''}
                    </small>
                  ))}
                </span>
              </div>
            )}
            {preview?.slots.map((service) => (
              <div key={service.serviceId}>
                <span>
                  <strong>3. Cliente escolhe “{service.serviceName}”</strong>
                  {service.options.length ? (
                    <>
                      <small>{service.prompt}</small>
                      <small>
                        {service.options
                          .map((option) => option.title)
                          .join(' · ')}
                      </small>
                    </>
                  ) : (
                    <small>
                      Nenhum horário livre nos próximos dias: confira o horário
                      de atendimento, a antecedência mínima e a agenda.
                    </small>
                  )}
                </span>
              </div>
            ))}
          </div>
        </article>
      </section>
    </>
  );
}
