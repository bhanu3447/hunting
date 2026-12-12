import { useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useApp } from '../app/context';
import { phase2Routes } from '../phase2';
import { phase3Routes } from '../phase3/routes';
import { phase5Routes } from '../phase5/routes';
import { InfinityMark, NavIcon } from './icons';
import { DemoBadge } from './ui';
import { useModal } from './useModal';
import { TAP_TARGET_CLASS } from '../lib/tap';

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

const GROUPS: { title: string; labels: string[] }[] = [
  { title: 'Overview', labels: ['Dashboard', 'Activity', 'Notifications'] },
  { title: 'Jobs', labels: ['Jobs', 'Recommended jobs', 'Remote jobs', 'Saved jobs', 'Import job', 'Search links', 'Companies'] },
  { title: 'Resume', labels: ['Master resume', 'Resume builder', 'Resume history'] },
  { title: 'Applications', labels: ['Tracker', 'Application queue', 'Screening answers', 'Interviews', 'Interview prep', 'Email import'] },
  { title: 'Insights', labels: ['Analytics', 'Daily reports', 'AI usage'] },
  { title: 'Account', labels: ['Profile', 'Preferences'] },
];

function groupedNav() {
  const known = new Set(GROUPS.flatMap((g) => g.labels));
  const groups = GROUPS.map((g) => ({ title: g.title, items: NAV.filter((n) => g.labels.includes(n.label)) }));
  const rest = NAV.filter((n) => !known.has(n.label));
  if (rest.length) groups.push({ title: 'More', items: rest });
  return groups.filter((g) => g.items.length);
}

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Main">
      {groupedNav().map((g) => (
        <div key={g.title}>
          <p className="nav-group-title">{g.title}</p>
          <div className="flex flex-col gap-0.5">
            {g.items.map((n) => (
              <NavLink key={n.to} to={n.to} end onClick={onNavigate} className="nav-link">
                <NavIcon label={n.label} />
                <span className="min-w-0 truncate">{n.label}</span>
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

function initials(email?: string | null) {
  const name = (email ?? '?').split('@')[0];
  const parts = name.split(/[._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase();
}

function UserBlock({ email }: { email?: string | null }) {
  return (
    <div className="user-block flex items-center gap-3 rounded-xl border border-white/15 p-2.5">
      <span className="avatar" aria-hidden="true">{initials(email)}</span>
      <div className="min-w-0">
        <p className="text-xs font-medium text-white">Signed in</p>
        <p className="truncate text-xs text-slate-400" title={email ?? ''}>{email ?? 'demo@local'}</p>
      </div>
    </div>
  );
}

function Panel({ email, onNavigate }: { email?: string | null; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 flex items-center gap-2.5 px-3 pt-1">
        <InfinityMark size={32} />
        <span className="gradient-text text-lg font-bold tracking-tight">Hunting</span>
      </div>
      <div className="nav-scroll min-h-0 flex-1 overflow-y-auto px-1 pb-6">
        <SideNav onNavigate={onNavigate} />
      </div>
      <UserBlock email={email} />
    </div>
  );
}

export function Layout() {
  const { api, session, toast } = useApp();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  useModal(navRef, open, () => setOpen(false));
  const current = NAV.filter((n) => (n.to === '/' ? pathname === '/' : pathname === n.to || pathname.startsWith(`${n.to}/`))).sort((a, b) => b.to.length - a.to.length)[0]?.label ?? 'Hunting';
  const section = GROUPS.find((g) => g.labels.includes(current))?.title ?? 'Workspace';
  return (
    <div className="min-h-screen md:flex">
      <a href="#main" className="skip-link">Skip to content</a>
      <aside className="shell-aside sticky top-0 hidden h-screen w-64 shrink-0 p-4 md:block">
        <Panel email={session?.email} />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="scrim absolute inset-0" onClick={() => setOpen(false)} aria-hidden="true" />
          <aside id="mobile-nav" ref={navRef} role="dialog" aria-modal="true" aria-label="Main menu" tabIndex={-1} className="shell-aside nav-panel relative h-full w-72 max-w-[85vw] p-4 shadow-2xl outline-none">
            <Panel email={session?.email} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <div className="min-w-0 flex-1 overflow-x-clip">
        <header className="topbar sticky top-0 z-30 flex items-center gap-2 px-3 py-2 sm:gap-3 sm:px-5">
          <button className="btn-ghost md:hidden" aria-label="Open menu" aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen(true)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
          </button>
          <div className="crumb min-w-0 shrink" aria-hidden="true">
            <span className="crumb-dot" />
            {section !== current && <span className="hidden sm:inline">{section}</span>}
            {section !== current && <span className="hidden text-slate-600 sm:inline">/</span>}
            <strong className="truncate">{current}</strong>
          </div>
          {api.mode === 'mock' && <DemoBadge />}
          <div className="ml-auto flex items-center gap-1.5">
            <button className={`btn-secondary whitespace-nowrap ${TAP_TARGET_CLASS}`} onClick={() => api.signOut().catch(() => toast('Sign out failed', 'error'))}>
              Sign out
            </button>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1840px] px-3 py-5 sm:px-5 md:px-8 md:py-8 2xl:px-12">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
