'use client';

import { type FormEvent, useEffect, useState } from 'react';

import { api, jsonBody } from '../../../src/lib/api';
import {
  describeOffice,
  type Office,
  retentionWarning,
} from '../../../src/lib/offices';

export default function OfficesPage() {
  const [offices, setOffices] = useState<Office[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  // Encerrar agenda a exclusão dos dados dos clientes do escritório. O
  // formulário de confirmação só abre por clique explícito, e um de cada vez.
  const [confirming, setConfirming] = useState<string | null>(null);

  async function load() {
    const data = await api<{ escritorios: Office[] }>('/judicial-offices');
    setOffices(data.escritorios);
  }

  useEffect(() => {
    void load().catch((caught: unknown) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, []);

  async function mutate(path: string, body: unknown, done: string) {
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await api(path, { method: 'POST', ...jsonBody(body) });
      await load();
      setNotice(done);
      setConfirming(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao salvar.');
    } finally {
      setSaving(false);
    }
  }

  async function cancel(event: FormEvent<HTMLFormElement>, office: Office) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await mutate(
      `/judicial-offices/${office.id}/cancel`,
      {
        confirmacao: String(data.get('confirmacao') ?? ''),
        motivo: String(data.get('motivo') ?? ''),
      },
      `"${office.nome}" foi encerrado. A contagem da retenção começou hoje.`,
    );
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Administração do sistema</p>
          <h1>Escritórios</h1>
          <p>
            Escritórios atendidos por esta instalação. Encerrar um contrato
            inicia a contagem da retenção: os processos dos clientes dele saem
            em 30 dias e o cadastro em 5 anos.
          </p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      {notice && <p className="badge">{notice}</p>}
      <section className="settings-grid">
        <article className="panel full-span">
          <h2>Contratos</h2>
          <p className="muted">
            Esta tela administra a contratação, não o conteúdo: ela mostra nome,
            data e quantidade de usuários, e nunca processos, clientes ou
            conversas de outro escritório.
          </p>
          <div className="setting-list">
            {offices?.map((office) => (
              <div className="service-setting" key={office.id}>
                <div className="service-setting-copy">
                  <strong>
                    {office.nome}
                    {office.ehOMeu && ' (o seu)'}
                  </strong>
                  <small>{describeOffice(office)}</small>
                  {office.canceladoEm && (
                    <small className="form-error">
                      {retentionWarning(office)}
                    </small>
                  )}
                </div>
                <div className="service-price-actions">
                  <span
                    className={office.canceladoEm ? 'badge danger' : 'badge'}
                  >
                    {office.canceladoEm ? 'Encerrado' : 'Ativo'}
                  </span>
                  {office.canceladoEm ? (
                    <button
                      disabled={saving}
                      onClick={() =>
                        void mutate(
                          `/judicial-offices/${office.id}/reactivate`,
                          {},
                          `"${office.nome}" voltou a ficar ativo. O que o expurgo já removeu não volta.`,
                        )
                      }
                      type="button"
                    >
                      Reativar
                    </button>
                  ) : confirming === office.id ? (
                    <form
                      className="compact-price-form"
                      onSubmit={(event) => void cancel(event, office)}
                    >
                      <input
                        aria-label={`Confirme o nome de ${office.nome}`}
                        autoComplete="off"
                        name="confirmacao"
                        placeholder={office.nome}
                        required
                      />
                      <input
                        aria-label={`Motivo do encerramento de ${office.nome}`}
                        maxLength={500}
                        name="motivo"
                        placeholder="Motivo (opcional)"
                      />
                      <button disabled={saving} type="submit">
                        Encerrar
                      </button>
                      <button
                        disabled={saving}
                        onClick={() => setConfirming(null)}
                        type="button"
                      >
                        Cancelar
                      </button>
                    </form>
                  ) : (
                    <button
                      disabled={saving}
                      onClick={() => {
                        setConfirming(office.id);
                        setError('');
                        setNotice('');
                      }}
                      type="button"
                    >
                      Encerrar contrato
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {offices?.length === 0 && (
            <p className="muted">Nenhum escritório cadastrado.</p>
          )}
        </article>
      </section>
    </>
  );
}
