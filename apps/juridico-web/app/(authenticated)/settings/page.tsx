'use client';

import { type FormEvent, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';

type OrganizationSettings = {
  name: string;
  timezone: string;
  businessHours?: Record<string, [string, string]> | null;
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

export default function SettingsPage() {
  const currentUser = useCurrentUser();
  const canManageSettings = ['OWNER', 'ADMIN'].includes(currentUser.role);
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
    const [nextOrganization, nextWhatsappInstances] = await Promise.all([
      api<OrganizationSettings>('/organization-settings'),
      api<WhatsAppInstanceQuality[]>('/whatsapp-instances'),
    ]);
    setOrganization(nextOrganization);
    setWhatsappInstances(nextWhatsappInstances);
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, []);

  async function updateOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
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
          <p>Horário de atendimento e conexão de WhatsApp do escritório.</p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="settings-grid">
        <article className="panel full-span">
          <h2>Organização</h2>
          <p className="muted">
            O horário de atendimento define os horários que o cliente pode
            escolher ao agendar uma consultoria pelo WhatsApp.
          </p>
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
        {canManageSettings && (
          <article className="panel full-span">
            <h2>Conectar WhatsApp</h2>
            <p className="muted">
              A conexão pertence a este escritório e fica no banco do PACEC
              Jurídico. O token é armazenado criptografado.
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
            horas. Uma conexão pausada por qualidade é reaberta pelo responsável
            pelo sistema.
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
                </div>
              </div>
            ))}
            {!whatsappInstances.length && (
              <p className="muted">Nenhuma instância configurada.</p>
            )}
          </div>
        </article>
      </section>
    </>
  );
}
