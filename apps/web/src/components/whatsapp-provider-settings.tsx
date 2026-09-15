'use client';

import { useState } from 'react';

import { api, jsonBody } from '../lib/api';

export function WhatsAppProviderSettings({
  onSaved,
}: {
  onSaved: () => Promise<void>;
}) {
  const [provider, setProvider] = useState('UAZAPI');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  return (
    <article className="panel full-span">
      <h2>Conectar WhatsApp</h2>
      <p>
        Configure o provedor desta organização. Para atualizar uma conexão,
        informe o mesmo identificador.
      </p>
      {error && <p role="alert">{error}</p>}
      <form
        className="settings-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          setSaving(true);
          setError('');
          try {
            await api('/whatsapp-instances', {
              method: 'POST',
              ...jsonBody({
                provider,
                displayName: data.get('displayName'),
                externalInstanceId: data.get('externalInstanceId'),
                accessToken: data.get('accessToken'),
                ...(provider === 'UAZAPI'
                  ? {
                      webhookSecret: data.get('webhookSecret'),
                      uazapiBaseUrl: data.get('uazapiBaseUrl'),
                    }
                  : {}),
                ...(provider === 'META_CLOUD'
                  ? {
                      metaWabaId: data.get('metaWabaId'),
                      metaApiVersion: data.get('metaApiVersion'),
                      metaJudicialTemplateName: data.get(
                        'metaJudicialTemplateName',
                      ),
                      metaJudicialTemplateLanguage: data.get(
                        'metaJudicialTemplateLanguage',
                      ),
                    }
                  : {}),
              }),
            });
            form.reset();
            await onSaved();
          } catch (caught) {
            setError(
              caught instanceof Error
                ? caught.message
                : 'Falha ao salvar conexão.',
            );
          } finally {
            setSaving(false);
          }
        }}
      >
        <label>
          Provedor
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
          >
            <option value="UAZAPI">UAZAPI</option>
            <option value="META_CLOUD">API oficial da Meta</option>
          </select>
        </label>
        <label>
          Nome da conexão
          <input name="displayName" required />
        </label>
        <label>
          {provider === 'META_CLOUD' ? 'Phone Number ID' : 'ID da instância'}
          <input name="externalInstanceId" required />
        </label>
        <label>
          Token de acesso
          <input
            name="accessToken"
            type="password"
            autoComplete="new-password"
            required
          />
        </label>
        {provider === 'UAZAPI' && (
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
              Segredo do webhook desta instância
              <input
                name="webhookSecret"
                type="password"
                autoComplete="new-password"
                minLength={16}
                maxLength={512}
                pattern="[A-Za-z0-9_-]+"
                title="Use letras, números, hífen ou sublinhado."
                required
              />
            </label>
          </>
        )}
        {provider === 'META_CLOUD' && (
          <>
            <label>
              WhatsApp Business Account ID
              <input name="metaWabaId" required />
            </label>
            <label>
              Versão da Graph API
              <input
                name="metaApiVersion"
                placeholder="vXX.0"
                pattern="v[0-9]+\.[0-9]+"
                required
              />
            </label>
            <label>
              Template para respostas jurídicas fora de 24 horas (opcional)
              <input
                name="metaJudicialTemplateName"
                placeholder="Ex.: atualizacao_processo"
              />
            </label>
            <label>
              Idioma do template jurídico
              <input name="metaJudicialTemplateLanguage" defaultValue="pt_BR" />
            </label>
          </>
        )}
        <button className="primary-button" type="submit" disabled={saving}>
          {saving ? 'Salvando…' : 'Salvar conexão'}
        </button>
      </form>
    </article>
  );
}
