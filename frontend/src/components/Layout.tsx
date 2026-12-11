import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useApp } from '../app/context';
import { phase2Routes } from '../phase2';
import { phase3Routes } from '../phase3/routes';
import { phase5Routes } from '../phase5/routes';
import { InfinityMark, NavIcon } from './icons';
import { DemoBadge } from './ui';

const NAV = [
  { to: '/', label: 'Dashboard' },
  { to: '/jobs', label: 'Jobs' },
  { to: '/import', label: 'Import job' },
  { to: '/saved', label: 'Saved jobs' },
  { to: '/tracker', label: 'Tracker' },
  { to: '/search-links', label: 'Search links' },
  { to: '/profile', label: 'Profile' },
  { to: '/preferences', label: 'Preferences' },
  ...[...phase2Routes, ...phase3Routes, ...phase5Routes].filter((r) => r.nav).map((r) => ({ to: `/${r.path}`, label: r.label })),
];

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium md:min-h-0 md:py-2 ${isActive ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`
          }
        >
          <NavIcon label={n.label} />
          <span className="min-w-0 truncate">{n.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export function Layout() {
  const { api, session, theme, toggleTheme, toast } = useApp();
  const [open, setOpen] = useState(false);
  const brand = (
    <div className="mb-6 flex items-center gap-2 px-3">
      <InfinityMark size={32} />
      <span className="text-lg font-semibold">Hunting</span>
    </div>
  );
  return (
    <div className="min-h-screen md:flex">
      <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-white p-4 md:block dark:border-slate-800 dark:bg-slate-900">
        {brand}
        <SideNav />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} aria-hidden="true" />
          <aside id="mobile-nav" className="relative h-full w-64 max-w-[85vw] overflow-y-auto bg-white p-4 shadow-xl dark:bg-slate-900">
            {brand}
            <SideNav onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 sm:gap-3 border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
          <button className="btn-ghost md:hidden" aria-label="Open menu" aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen(true)}>
            ☰
          </button>
          {api.mode === 'mock' && <DemoBadge />}
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-sm text-slate-500 sm:inline">{session?.email}</span>
            <button className="btn-ghost" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
              {theme === 'dark' ? '☀' : '☾'}
            </button>
            <button
              className="btn-secondary"
              onClick={() => api.signOut().catch(() => toast('Sign out failed', 'error'))}
            >
              Sign out
            </button>
          </div>
        </header>
        <main className="mx-auto max-w-6xl p-3 sm:p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
