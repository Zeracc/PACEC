'use client';

import { useEffect, useState } from 'react';

import { api, jsonBody } from '../lib/api';

type Template = {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  components?: Array<{ type: string; format?: string; text?: string }>;
};

export function MetaTemplateComposer({
  instanceId,
  conversationId,
  optedOut,
  onSent,
}: {
  instanceId: string;
  conversationId: string;
  optedOut: boolean;
  onSent: () => Promise<void>;
}) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selected, setSelected] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => {
    let active = true;
    setSelected('');
    setValues({});
    setTemplates([]);
    setError('');
    api<Template[]>(`/whatsapp-instances/${instanceId}/templates`)
      .then((items) => {
        if (active)
          setTemplates(items.filter((item) => item.status === 'APPROVED'));
      })
      .catch(() => {
        if (active)
          setError('Não foi possível consultar os templates aprovados.');
      });
    return () => {
      active = false;
    };
  }, [instanceId, conversationId]);
  const template = templates.find((item) => item.id === selected);
  const components =
    template?.components?.filter((component) =>
      ['BODY', 'HEADER'].includes(component.type),
    ) ?? [];
  const fields = components.flatMap((component) =>
    Array.from(
      new Set(
        Array.from(
          (component.text ?? '').matchAll(/\{\{(\w+)\}\}/g),
          (match) => match[1]!,
        ),
      ),
    ).map((name) => ({ component: component.type.toLowerCase(), name })),
  );
  const unsupported = template?.components?.some(
    (component) =>
      (component.type === 'HEADER' && component.format !== 'TEXT') ||
      component.type === 'BUTTONS',
  );
  return (
    <details className="panel">
      <summary>Enviar template aprovado</summary>
      <p>
        Fora da janela de 24 horas, escolha um template aprovado pela Meta. O
        consentimento é verificado antes do envio.
      </p>
      {error && <p role="alert">{error}</p>}
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!template || unsupported) return;
          setSending(true);
          setError('');
          try {
            await api(`/conversations/${conversationId}/messages`, {
              method: 'POST',
              ...jsonBody({
                clientMessageId: crypto.randomUUID(),
                template: {
                  name: template.name,
                  language: template.language,
                  components: components
                    .filter((component) =>
                      fields.some(
                        (field) =>
                          field.component === component.type.toLowerCase(),
                      ),
                    )
                    .map((component) => ({
                      type: component.type.toLowerCase(),
                      parameters: fields
                        .filter(
                          (field) =>
                            field.component === component.type.toLowerCase(),
                        )
                        .map((field) => ({
                          type: 'text',
                          text: values[`${field.component}:${field.name}`],
                          ...(/^\d+$/.test(field.name)
                            ? {}
                            : { parameter_name: field.name }),
                        })),
                    })),
                },
              }),
            });
            await onSent();
            setSelected('');
            setValues({});
          } catch (caught) {
            setError(
              caught instanceof Error ? caught.message : 'Falha no envio.',
            );
          } finally {
            setSending(false);
          }
        }}
      >
        <label>
          Template
          <select
            required
            value={selected}
            onChange={(event) => {
              setSelected(event.target.value);
              setValues({});
            }}
          >
            <option value="">Selecione</option>
            {templates.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.language} · {item.category}
              </option>
            ))}
          </select>
        </label>
        {components.map((component) => (
          <p key={component.type}>{component.text}</p>
        ))}
        {fields.map((field) => (
          <label key={`${field.component}:${field.name}`}>
            Valor {field.name}
            <input
              required
              value={values[`${field.component}:${field.name}`] ?? ''}
              onChange={(event) =>
                setValues((previous) => ({
                  ...previous,
                  [`${field.component}:${field.name}`]: event.target.value,
                }))
              }
            />
          </label>
        ))}
        {unsupported && (
          <p>
            Este template contém mídia ou botões. Escolha um template de texto
            para enviar pelo painel.
          </p>
        )}
        {!templates.length && !error && (
          <p>
            Nenhum template aprovado disponível. A conversa permanece para
            atendimento humano.
          </p>
        )}
        <button
          type="submit"
          className="primary-button"
          disabled={!template || sending || optedOut || unsupported}
        >
          {sending ? 'Enviando…' : 'Enviar template'}
        </button>
      </form>
    </details>
  );
}
