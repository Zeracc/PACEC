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

import { alertBadge, ALERTS_CHANGED_EVENT, unreadAlerts } from '../lib/alerts';
import { api } from '../lib/api';
import { canViewTeam } from '../lib/team-access';
import type { User } from '../lib/types';
import { Icon, type IconName } from './icons';

const workspaceNavigation: {
  href: string;
  label: string;
  icon: IconName;
}[] = [
  { href: '/dashboard', label: 'Painel', icon: 'dashboard' },
  { href: '/conversations', label: 'Conversas', icon: 'conversations' },
  { href: '/leads', label: 'Clientes', icon: 'clients' },
  { href: '/pipeline', label: 'Funil', icon: 'funnel' },
  { href: '/appointments', label: 'Agenda', icon: 'calendar' },
  { href: '/processes', label: 'Processos', icon: 'folder' },
  { href: '/intimations', label: 'Intimações', icon: 'scale' },
];

const resourceNavigation: {
  href: string;
  label: string;
  icon: IconName;
  team?: boolean;
  admin?: boolean;
  systemAdmin?: boolean;
}[] = [
  { href: '/notifications', label: 'Alertas', icon: 'bell' },
  // Equipe: o gestor também vê, para cuidar das OABs (entrega 008).
  { href: '/team', label: 'Equipe', icon: 'team', team: true },
  { href: '/settings', label: 'Configurações', icon: 'settings', admin: true },
  // Catálogo de serviços: só o responsável pelo sistema, nunca o escritório
  // (apps/juridico-api/src/system-admin.ts).
  { href: '/catalog', label: 'Catálogo', icon: 'catalog', systemAdmin: true },
  // Escritórios: a única tela que cruza a fronteira entre escritórios, e só
  // para administrar o contrato (apps/juridico-api/src/judicial-offices.controller.ts).
  {
    href: '/offices',
    label: 'Escritórios',
    icon: 'catalog',
    systemAdmin: true,
  },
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
  const [systemAdmin, setSystemAdmin] = useState(false);
  const [error, setError] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [unreadAlertCount, setUnreadAlertCount] = useState(0);

  useEffect(() => {
    api<User>('/auth/me')
      .then(setUser)
      .catch(() => router.replace('/login'));
    api<{ systemAdmin: boolean }>('/judicial-services/access')
      .then((access) => setSystemAdmin(access.systemAdmin))
      .catch(() => setSystemAdmin(false));
  }, [router]);

  // Alertas não lidos: ao abrir o painel, a cada troca de tela, a cada minuto
  // e quando a tela Alertas marca um como lido. Falha na contagem mantém o
  // último número; o painel não fica bloqueado por isso.
  useEffect(() => {
    if (!user) return;
    let active = true;
    function refreshAlerts() {
      api<{ readAt: string | null }[]>('/notifications')
        .then((items) => {
          if (active) setUnreadAlertCount(unreadAlerts(items));
        })
        .catch((caught: unknown) => {
          console.warn(
            'Falha ao contar alertas não lidos:',
            caught instanceof Error ? caught.message : caught,
          );
        });
    }
    refreshAlerts();
    const interval = window.setInterval(refreshAlerts, 60_000);
    window.addEventListener(ALERTS_CHANGED_EVENT, refreshAlerts);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener(ALERTS_CHANGED_EVENT, refreshAlerts);
    };
  }, [user, pathname]);

  useEffect(() => {
    setTheme(
      document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    );
    setSidebarCollapsed(localStorage.getItem('pacec-sidebar') === 'collapsed');
  }, []);

  useEffect(() => {
    if (!preferencesOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setPreferencesOpen(false);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [preferencesOpen]);

  function applyTheme(nextTheme: 'light' | 'dark') {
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
  const alertsBadge = alertBadge(unreadAlertCount);
  return (
    <CurrentUserContext.Provider value={user}>
      <div
        className={
          sidebarCollapsed ? 'app-shell sidebar-collapsed' : 'app-shell'
        }
      >
        <aside className="sidebar">
          <div className="brand">
            <img
              alt="PACEC Jurídico"
              className="brand-mark"
              src="/brand-mark.png"
            />
            <div>
              <strong>PACEC Jurídico</strong>
              <small>Acompanhamento processual</small>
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
            <Icon
              name={sidebarCollapsed ? 'chevronRight' : 'chevronLeft'}
              size={16}
            />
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
                  <span>
                    <Icon name={item.icon} />
                  </span>
                  {item.label}
                </Link>
              ))}
            </div>
            <div className="nav-section">
              {!sidebarCollapsed && <p className="nav-group-label">Recursos</p>}
              {resourceNavigation
                .filter(
                  (item) =>
                    (!item.admin || isAdmin) &&
                    (!item.team || canViewTeam(user.role)) &&
                    (!item.systemAdmin || systemAdmin),
                )
                .map((item) => {
                  // Sino de Alertas com a quantidade de não lidos.
                  const badge =
                    item.href === '/notifications' ? alertsBadge : null;
                  return (
                    <Link
                      aria-label={badge?.label}
                      className={
                        pathname === item.href || pathname.startsWith(item.href)
                          ? 'nav-item active'
                          : 'nav-item'
                      }
                      href={item.href}
                      key={item.href}
                      title={
                        sidebarCollapsed
                          ? (badge?.label ?? item.label)
                          : undefined
                      }
                    >
                      <span>
                        <Icon name={item.icon} />
                        {badge && (
                          <b aria-hidden="true" className="nav-badge">
                            {badge.text}
                          </b>
                        )}
                      </span>
                      {item.label}
                    </Link>
                  );
                })}
            </div>
          </nav>
          <div className="profile-card">
            <button
              aria-expanded={preferencesOpen}
              aria-haspopup="dialog"
              className="profile-card-trigger"
              onClick={() => setPreferencesOpen(true)}
              title="Preferências da conta"
              type="button"
            >
              <span className="avatar">{user.name[0]?.toUpperCase()}</span>
              <div>
                <strong>{user.name}</strong>
                <small>{user.email}</small>
              </div>
            </button>
            <button aria-label="Sair" className="icon-button" onClick={logout}>
              <Icon name="logout" />
            </button>
          </div>
          {error && <p className="inline-error">{error}</p>}
        </aside>
        <main className="workspace">{children}</main>
      </div>
      {preferencesOpen && (
        <div
          className="preferences-overlay"
          onClick={() => setPreferencesOpen(false)}
        >
          <div
            aria-label="Preferências da conta"
            className="preferences-panel"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <header className="preferences-panel-header">
              <div className="preferences-panel-identity">
                <span className="avatar">{user.name[0]?.toUpperCase()}</span>
                <div>
                  <strong>{user.name}</strong>
                  <small>{user.email}</small>
                </div>
              </div>
              <button
                aria-label="Fechar preferências"
                className="icon-button"
                onClick={() => setPreferencesOpen(false)}
                type="button"
              >
                <Icon name="close" />
              </button>
            </header>

            <section className="preferences-section">
              <p className="preferences-section-label">Aparência</p>
              <div className="theme-picker">
                <button
                  aria-pressed={theme === 'light'}
                  className={
                    theme === 'light' ? 'theme-option active' : 'theme-option'
                  }
                  onClick={() => applyTheme('light')}
                  type="button"
                >
                  <Icon name="sun" size={16} />
                  Modo claro
                </button>
                <button
                  aria-pressed={theme === 'dark'}
                  className={
                    theme === 'dark' ? 'theme-option active' : 'theme-option'
                  }
                  onClick={() => applyTheme('dark')}
                  type="button"
                >
                  <Icon name="moon" size={16} />
                  Modo escuro
                </button>
              </div>
            </section>

            <footer className="preferences-panel-footer">
              <button
                className="secondary-button"
                onClick={logout}
                type="button"
              >
                <Icon name="logout" size={16} /> Sair da conta
              </button>
            </footer>
          </div>
        </div>
      )}
    </CurrentUserContext.Provider>
  );
}
