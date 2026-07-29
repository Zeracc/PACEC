'use client';

import { type FormEvent, useState } from 'react';

import { api, jsonBody } from '../../../src/lib/api';

export default function ContactsPage() {
  const [data, setData] = useState<unknown>(null);
  const [error, setError] = useState('');

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError('');
    try {
      setData(
        await api('/contacts/export', {
          method: 'POST',
          ...jsonBody({
            phone: form.get('phone') || undefined,
            email: form.get('email') || undefined,
          }),
        }),
      );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Contato não encontrado.',
      );
    }
  }

  function download() {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json',
    });
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = `exportacao-contato-${new Date().toISOString()}.json`;
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">LGPD</p>
          <h1>Dados do contato</h1>
          <p>Localize e exporte os dados consolidados de uma pessoa.</p>
        </div>
      </header>
      <section className="panel compact-panel">
        <form className="grid" onSubmit={search}>
          <label>
            Telefone
            <input name="phone" placeholder="5511999999999" />
          </label>
          <label>
            E-mail
            <input
              name="email"
              placeholder="contato@empresa.com"
              type="email"
            />
          </label>
          <button className="primary-button" type="submit">
            Localizar dados
          </button>
        </form>
        {error && <p className="form-error">{error}</p>}
      </section>
      {data && (
        <section className="panel section-gap">
          <div className="page-header">
            <div>
              <h2>Exportação pronta</h2>
              <p>O acesso foi registrado na auditoria.</p>
            </div>
            <button className="primary-button" onClick={download}>
              Baixar JSON
            </button>
          </div>
          <pre className="data-preview">{JSON.stringify(data, null, 2)}</pre>
        </section>
      )}
    </>
  );
}
