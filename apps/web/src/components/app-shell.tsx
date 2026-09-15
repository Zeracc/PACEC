'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react';

import { api } from '../lib/api';
import type { User } from '../lib/types';

const workspaceNavigation = [
  { href: '/dashboard', label: 'Painel', icon: '◫' },
  { href: '/conversations', label: 'Conversas', icon: '◌' },
  { href: '/leads', label: 'Clientes', icon: '◇' },
  { href: '/pipeline', label: 'Funil', icon: '▥' },
  { href: '/appointments', label: 'Agenda', icon: '▦' },
  { href: '/processes', label: 'Processos', icon: '☷' },
  { href: '/follow-ups', label: 'Acompanhamentos', icon: '↗' },
];

const resourceNavigation = [
  { href: '/notifications', label: 'Alertas', icon: '◉' },
  { href: '/contacts', label: 'Contatos', icon: '◎', admin: true },
  { href: '/team', label: 'Equipe', icon: '♙', admin: true },
  { href: '/settings', label: 'Configurações', icon: '⚙', admin: true },
];

const CurrentUserContext = createContext<User | null>(null);

export function useCurrentUser() {
  const user = useContext(CurrentUserContext);
  if (!user) throw new Error('Authenticated user is unavailable.');
  return user;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => {
    api<User>('/auth/me')
      .then(setUser)
      .catch(() => router.replace('/login'));
  }, [router]);

  useEffect(() => {
    setTheme(
      document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    );
    setSidebarCollapsed(localStorage.getItem('pacec-sidebar') === 'collapsed');
  }, []);

  function toggleTheme() {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = nextTheme;
    document.documentElement.style.colorScheme = nextTheme;
    localStorage.setItem('pacec-theme', nextTheme);
    setTheme(nextTheme);
  }

  function toggleSidebar() {
    const nextCollapsed = !sidebarCollapsed;
    localStorage.setItem(
      'pacec-sidebar',
      nextCollapsed ? 'collapsed' : 'expanded',
    );
    setSidebarCollapsed(nextCollapsed);
  }

  async function logout() {
    setError('');
    try {
      await api('/auth/logout', { method: 'POST' });
      router.replace('/login');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao sair.');
    }
  }

  if (!user) {
    return (
      <main className="centered-state">
        <span className="spinner" />
        <p>Carregando seu espaço de trabalho…</p>
      </main>
    );
  }

  const isAdmin = ['OWNER', 'ADMIN'].includes(user.role);
  return (
    <CurrentUserContext.Provider value={user}>
      <div
        className={
          sidebarCollapsed ? 'app-shell sidebar-collapsed' : 'app-shell'
        }
      >
        <aside className="sidebar">
          <div className="brand">
            <span className="brand-mark">P</span>
            <div>
              <strong>PACEC</strong>
              <small>Automação comercial</small>
            </div>
          </div>
          <button
            aria-label={
              sidebarCollapsed
                ? 'Expandir menu lateral'
                : 'Recolher menu lateral'
            }
            aria-pressed={sidebarCollapsed}
            className="sidebar-collapse-toggle"
            onClick={toggleSidebar}
            title={
              sidebarCollapsed
                ? 'Expandir menu lateral'
                : 'Recolher menu lateral'
            }
            type="button"
          >
            {sidebarCollapsed ? '›' : '‹'}
          </button>
          <button
            aria-label={
              theme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'
            }
            aria-pressed={theme === 'dark'}
            className="sidebar-theme-toggle"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Modo claro' : 'Modo escuro'}
            type="button"
          >
            <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
          </button>
          <nav>
            <div className="nav-section">
              {!sidebarCollapsed && (
                <p className="nav-group-label">Local de trabalho</p>
              )}
              {workspaceNavigation.map((item) => (
                <Link
                  className={
                    pathname === item.href ||
                    (item.href !== '/dashboard' &&
                      pathname.startsWith(item.href))
                      ? 'nav-item active'
                      : 'nav-item'
                  }
                  href={item.href}
                  key={item.href}
                  title={sidebarCollapsed ? item.label : undefined}
                >
                  <span>{item.icon}</span>
                  {item.label}
                </Link>
              ))}
            </div>
            <div className="nav-section">
              {!sidebarCollapsed && <p className="nav-group-label">Recursos</p>}
              {resourceNavigation
                .filter((item) => !item.admin || isAdmin)
                .map((item) => (
                  <Link
                    className={
                      pathname === item.href || pathname.startsWith(item.href)
                        ? 'nav-item active'
                        : 'nav-item'
                    }
                    href={item.href}
                    key={item.href}
                    title={sidebarCollapsed ? item.label : undefined}
                  >
                    <span>{item.icon}</span>
                    {item.label}
                  </Link>
                ))}
            </div>
          </nav>
          <button
            aria-label={
              theme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'
            }
            className="theme-toggle theme-toggle-mobile"
            onClick={toggleTheme}
            type="button"
          >
            <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
          </button>
          <div className="profile-card">
            <span className="avatar">{user.name[0]?.toUpperCase()}</span>
            <div>
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </div>
            <button aria-label="Sair" className="icon-button" onClick={logout}>
              ↪
            </button>
          </div>
          {error && <p className="inline-error">{error}</p>}
        </aside>
        <main className="workspace">{children}</main>
      </div>
    </CurrentUserContext.Provider>
  );
}
