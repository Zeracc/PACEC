'use client';

import { type FormEvent, useEffect, useState } from 'react';

import { api, jsonBody } from '../../../src/lib/api';
import type { User } from '../../../src/lib/types';

export default function TeamPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState('');

  async function load() {
    setUsers(await api<User[]>('/users'));
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      await api('/users', {
        method: 'POST',
        ...jsonBody({
          name: data.get('name'),
          email: data.get('email'),
          password: data.get('password'),
          role: data.get('role'),
        }),
      });
      form.reset();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao criar.');
    }
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Organização</p>
          <h1>Equipe</h1>
          <p>Usuários, perfis e acesso ao atendimento.</p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="grid split-grid">
        <article className="panel">
          <h2>Membros</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>E-mail</th>
                  <th>Papel</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td>{user.name}</td>
                    <td>{user.email}</td>
                    <td>
                      <span className="badge">{user.role}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
        <article className="panel">
          <h2>Novo usuário</h2>
          <form className="grid" onSubmit={create}>
            <label>
              Nome
              <input name="name" required />
            </label>
            <label>
              E-mail
              <input name="email" required type="email" />
            </label>
            <label>
              Senha inicial
              <input minLength={12} name="password" required type="password" />
            </label>
            <label>
              Papel
              <select defaultValue="AGENT" name="role">
                {['ADMIN', 'MANAGER', 'AGENT', 'VIEWER'].map((role) => (
                  <option key={role}>{role}</option>
                ))}
              </select>
            </label>
            <button className="primary-button" type="submit">
              Criar usuário
            </button>
          </form>
        </article>
      </section>
    </>
  );
}
