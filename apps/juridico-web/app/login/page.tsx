'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

import { api, jsonBody } from '../../src/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setLoading(true);
    setError('');
    try {
      await api('/auth/login', {
        method: 'POST',
        ...jsonBody({
          email: form.get('email'),
          password: form.get('password'),
        }),
      });
      router.replace('/dashboard');
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Não foi possível entrar.',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-aside">
        <div className="brand brand-light">
          <img
            alt="PACEC Jurídico"
            className="brand-mark"
            src="/brand-mark.png"
          />
          <strong>PACEC Jurídico</strong>
        </div>
        <div>
          <p className="eyebrow">Acompanhamento processual</p>
          <h1>Processos, atendimento e clientes em um só lugar.</h1>
          <p>
            Consultas, contatos autorizados e acompanhamento comercial em um só
            fluxo.
          </p>
        </div>
        <small>Seguro, rastreável e feito para escritórios de advocacia.</small>
      </section>
      <section className="login-panel">
        {/* method="post" é a rede de proteção para o envio nativo que ocorre
            quando o React ainda não hidratou: sem ele o navegador manda o
            formulário como GET e a senha vai parar na URL, no histórico e nos
            logs do servidor. O envio real continua sendo o fetch em submit(). */}
        <form className="login-form" method="post" onSubmit={submit}>
          <p className="eyebrow">Bem-vindo</p>
          <h2>Acesse seu painel</h2>
          <p className="muted">Use as credenciais da sua organização.</p>
          <label>
            E-mail
            <input
              autoComplete="email"
              name="email"
              placeholder="voce@escritorio.com.br"
              required
              type="email"
            />
          </label>
          <label>
            Senha
            <input
              autoComplete="current-password"
              minLength={8}
              name="password"
              required
              type="password"
            />
          </label>
          {error && <p className="form-error">{error}</p>}
          <button className="primary-button" disabled={loading} type="submit">
            {loading ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
      </section>
    </main>
  );
}
