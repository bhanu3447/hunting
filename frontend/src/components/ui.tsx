import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { categoryLabel } from '../lib/match';
import { InfinityMark } from './icons';

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="space-y-3 py-4" aria-busy="true">
      <div className="flex items-center gap-2 text-sm text-slate-400">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-cyan-300" aria-hidden="true" />
        <span>{label}…</span>
      </div>
      <div className="skeleton h-16 w-full" aria-hidden="true" />
      <div className="skeleton h-16 w-full" aria-hidden="true" />
      <div className="skeleton h-16 w-2/3" aria-hidden="true" />
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-2 border-dashed py-12 text-center">
      <span className="mb-1 grid h-12 w-12 place-content-center rounded-2xl border border-white/10 bg-white/5 text-cyan-300" aria-hidden="true">
        <InfinityMark size={28} />
      </span>
      <p className="text-base font-semibold">{title}</p>
      {children && <div className="max-w-md text-sm text-slate-400">{children}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="card border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
      <p className="font-medium">Could not load data</p>
      <p className="mt-1 text-sm">{message}</p>
      {onRetry && (
        <button className="btn-secondary mt-3" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function DemoBadge() {
  return (
    <span
      className="demo-badge badge badge-warn bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
      title="Mock mode: data is fake and stored only in this browser"
    >
      DEMO DATA
    </span>
  );
}

const CATEGORY_CLASS: Record<string, string> = {
  excellent: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  good: 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200',
  partial: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
  low: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
};
const RING_COLOR: Record<string, string> = { excellent: '#34d399', good: '#22d3ee', partial: '#fbbf24', low: '#94a3d8' };

export function ScoreBadge({ score, category }: { score: number; category: string }) {
  return (
    <span className={`chip gap-2 pl-1 ${CATEGORY_CLASS[category] ?? CATEGORY_CLASS.low}`} title={`${categoryLabel(category)} (estimated, not an employer ATS score)`}>
      <span className="score-ring !h-7 !w-7 !text-[11px]" style={{ ['--pct' as string]: Math.max(0, Math.min(100, score)), ['--ring' as string]: RING_COLOR[category] ?? RING_COLOR.low }}>
        <strong>{score}</strong>
      </span>
      <span>{categoryLabel(category)}</span>
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children(id)}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

/** Free-text chips (skills, roles, keywords). Enter or comma adds; trimmed, de-duplicated, length-capped. */
export function ChipsInput({ label, values, onChange, placeholder, max = 100 }: { label: string; values: string[]; onChange: (v: string[]) => void; placeholder?: string; max?: number }) {
  const [draft, setDraft] = useState('');
  const id = useId();
  const add = () => {
    const parts = draft.split(',').map((p) => p.trim().slice(0, 80)).filter(Boolean);
    const next = [...values];
    for (const p of parts) if (!next.some((v) => v.toLowerCase() === p.toLowerCase()) && next.length < max) next.push(p);
    onChange(next);
    setDraft('');
  };
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="chips-input-inner input flex flex-wrap gap-1.5 !p-2">
        {values.map((v) => (
          <span key={v} className="chip bg-indigo-50 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200">
            {v}
            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))} className="hover:text-rose-600">
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          placeholder={placeholder ?? 'Type and press Enter'}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add();
            } else if (e.key === 'Backspace' && !draft && values.length) onChange(values.slice(0, -1));
          }}
          onBlur={() => draft.trim() && add()}
          className="min-w-[8rem] flex-1 !border-0 !bg-transparent px-1 text-sm !shadow-none !outline-none"
        />
      </div>
    </div>
  );
}

export function CheckboxGroup({ legend, options, values, onChange }: { legend: string; options: readonly string[]; values: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset>
      <legend className="label">{legend}</legend>
      <div className="flex flex-wrap gap-3">
        {options.map((o) => (
          <label key={o} className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-sm transition hover:border-white/25">
            <input
              type="checkbox"
              checked={values.includes(o)}
              onChange={(e) => onChange(e.target.checked ? [...values, o] : values.filter((v) => v !== o))}
              className="h-4 w-4 accent-indigo-600"
            />
            {o.replace(/_/g, ' ')}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Right-side drawer (dialog) with Escape to close and focus moved inside. */
export function Drawer({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="scrim absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="drawer-panel relative h-full w-full max-w-2xl overflow-y-auto p-6 outline-none"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="btn-ghost" onClick={onClose} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function StatCard({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="card stat">
      <p className="stat-label">{label}</p>
      <p className="stat-value">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}
