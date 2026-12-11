// Shared Phase 2 UI. All resume/JD text is rendered as React text nodes (escaped), never as HTML.
import { useRef, type ReactNode } from 'react';
import { useModal } from '../components/useModal';
import type { KeywordCoverage, StructuredResume, Validation } from './types';
import { PRINT_CSS, PRINT_ROOT_ID } from './util';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="border-b border-slate-300 pb-0.5 text-xs font-bold uppercase tracking-widest text-slate-700">{title}</h3>
      <div className="mt-2">{children}</div>
    </section>
  );
}

/** Single-column ATS template. `printable` marks it as the only thing window.print() outputs. */
export function ResumePreview({ resume, printable = false }: { resume: StructuredResume; printable?: boolean }) {
  const c = resume.contact ?? {};
  const contact = [c.email, c.phone, c.location, ...(c.links ?? [])].filter(Boolean).join('  |  ');
  const blank = !resume.name && !resume.headline && !resume.summary && !resume.skills?.length && !resume.experience?.length;
  if (blank) {
    return (
      <article data-testid="resume-preview" className="rounded-lg border border-dashed border-slate-500 p-6 text-sm text-slate-400">
        Nothing to preview yet. Fill in the form or import a PDF and the resume appears here.
      </article>
    );
  }
  return (
    <article id={printable ? PRINT_ROOT_ID : undefined} data-testid="resume-preview" className="rounded-lg border border-slate-200 bg-white p-6 font-serif text-[13px] leading-snug text-slate-900 shadow-sm">
      {printable && <style>{PRINT_CSS}</style>}
      <header className="text-center">
        <h2 className="text-xl font-bold">{resume.name || 'Your name'}</h2>
        {resume.headline && <p className="text-sm">{resume.headline}</p>}
        {contact && <p className="mt-1 text-xs text-slate-600">{contact}</p>}
      </header>
      {resume.summary && (
        <Section title="Summary">
          <p>{resume.summary}</p>
        </Section>
      )}
      {resume.skills?.length > 0 && (
        <Section title="Skills">
          <p>{resume.skills.join(' · ')}</p>
        </Section>
      )}
      {resume.experience?.length > 0 && (
        <Section title="Experience">
          {resume.experience.map((e, i) => (
            <div key={i} className="mb-2">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>
                  {e.title}, {e.company}
                  {e.location ? ` — ${e.location}` : ''}
                </strong>
                <span className="text-slate-600">
                  {e.start} – {e.end || 'Present'}
                </span>
              </div>
              <ul className="ml-5 list-disc">
                {(e.bullets ?? []).map((b, j) => (
                  <li key={j}>{b}</li>
                ))}
              </ul>
            </div>
          ))}
        </Section>
      )}
      {(resume.projects?.length ?? 0) > 0 && (
        <Section title="Projects">
          {resume.projects!.map((p, i) => (
            <div key={i} className="mb-2">
              <strong>{p.name}</strong>
              {p.tech?.length ? <span className="text-slate-600"> ({p.tech.join(', ')})</span> : null}
              <ul className="ml-5 list-disc">
                {(p.bullets ?? []).map((b, j) => (
                  <li key={j}>{b}</li>
                ))}
              </ul>
            </div>
          ))}
        </Section>
      )}
      {(resume.education?.length ?? 0) > 0 && (
        <Section title="Education">
          {resume.education!.map((ed, i) => (
            <p key={i}>{[ed.degree, ed.institution, ed.year, ed.grade].filter(Boolean).join(', ')}</p>
          ))}
        </Section>
      )}
      {(resume.certifications?.length ?? 0) > 0 && (
        <Section title="Certifications">
          <ul className="ml-5 list-disc">
            {resume.certifications!.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </Section>
      )}
    </article>
  );
}

export function CoverageView({ coverage }: { coverage: KeywordCoverage }) {
  return (
    <div>
      <div className="mb-2 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded bg-slate-200 dark:bg-white/15" role="progressbar" aria-label="Keyword coverage" aria-valuenow={coverage.pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-emerald-500" style={{ width: `${coverage.pct}%` }} />
        </div>
        <strong className="text-sm">{coverage.pct}%</strong>
      </div>
      <div className="flex flex-wrap gap-1">
        {coverage.covered.map((k) => (
          <span key={k} className="chip bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">✓ {k}</span>
        ))}
        {coverage.missing.map((k) => (
          <span key={k} className="chip bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200" title="Not in your master resume — not added (no fabrication)">✗ {k}</span>
        ))}
      </div>
    </div>
  );
}

export function ViolationList({ validation }: { validation: Validation | null }) {
  if (!validation) return <p className="text-sm text-slate-500">Not validated.</p>;
  if (validation.ok) return <p className="text-sm text-emerald-700 dark:text-emerald-300">✓ No new facts vs master resume.</p>;
  return (
    <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
      <p className="font-medium">Possible fabrication — approval blocked ({validation.violations.length})</p>
      <ul className="ml-5 mt-1 list-disc">
        {validation.violations.map((v, i) => (
          <li key={i}>{v.message}</li>
        ))}
      </ul>
    </div>
  );
}

/** Before/after (or version A vs B): summary, skills order, bullets per role. */
export function ResumeDiff({ before, after, labels = ['Master', 'Tailored'] }: { before: StructuredResume; after: StructuredResume; labels?: [string, string] }) {
  const beforeBullets = new Set(before.experience.flatMap((e) => e.bullets ?? []));
  return (
    <div className="space-y-4 text-sm">
      <div>
        <h4 className="font-medium">Summary {before.summary === after.summary ? <span className="text-slate-500">(unchanged)</span> : <span className="text-amber-600">(changed)</span>}</h4>
        {before.summary !== after.summary && (
          <div className="mt-1 grid gap-2 md:grid-cols-2">
            <p className="rounded bg-slate-100 p-2 dark:bg-slate-800"><span className="text-xs text-slate-500">{labels[0]}: </span>{before.summary}</p>
            <p className="rounded bg-emerald-50 p-2 dark:bg-emerald-950/40"><span className="text-xs text-slate-500">{labels[1]}: </span>{after.summary}</p>
          </div>
        )}
      </div>
      <div>
        <h4 className="font-medium">Skills order</h4>
        <ol className="mt-1 flex flex-wrap gap-1">
          {after.skills.map((s, i) => {
            const was = before.skills.indexOf(s);
            const moved = was !== i;
            return (
              <li key={s} className={`chip ${was < 0 ? 'bg-rose-100 text-rose-800' : moved ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-700'} dark:bg-slate-800 dark:text-slate-200`} title={was < 0 ? `Not in ${labels[0]}` : `${labels[0]} position ${was + 1}`}>
                {i + 1}. {s}
                {moved && was >= 0 ? ` (was ${was + 1})` : ''}
              </li>
            );
          })}
        </ol>
      </div>
      {after.experience.map((e, i) => {
        const m = before.experience.find((x) => x.company === e.company && x.title === e.title);
        const removed = (m?.bullets ?? []).filter((b) => !(e.bullets ?? []).includes(b));
        return (
          <div key={i}>
            <h4 className="font-medium">
              {e.title}, {e.company}
            </h4>
            <ul className="ml-5 mt-1 list-disc">
              {(e.bullets ?? []).map((b, j) => {
                const orig = m?.bullets.indexOf(b) ?? -1;
                const tag = !beforeBullets.has(b) ? 'reworded/new' : orig !== j ? `moved from ${orig + 1}` : '';
                return (
                  <li key={j} className={tag === 'reworded/new' ? 'text-amber-700 dark:text-amber-300' : ''}>
                    {b} {tag && <span className="text-xs text-slate-500">[{tag}]</span>}
                  </li>
                );
              })}
              {removed.map((b, j) => (
                <li key={`r${j}`} className="text-slate-400 line-through">
                  {b}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmDialog({ open, title, children, confirmLabel, onConfirm, onCancel }: { open: boolean; title: string; children: ReactNode; confirmLabel: string; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModal(ref, open, onCancel);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="scrim absolute inset-0" onClick={onCancel} aria-hidden="true" />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="card relative w-full max-w-md outline-none">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <div className="mt-2 text-sm">{children}</div>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn-primary" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function UsageBar({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((100 * used) / limit)) : 100;
  const color = pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-indigo-500';
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span>{label}</span>
        <span>
          {used} / {limit}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded bg-slate-200 dark:bg-slate-800" role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit}>
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Loading placeholder: shimmering glass blocks (replaces the bare spinner). Announces "Loading" to screen readers. */
export function Skeleton({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="card" aria-hidden="true">
          <div className="skeleton h-4 w-1/3 bg-slate-200" />
          <div className="skeleton mt-4 h-3 w-full bg-slate-200/70" />
          <div className="skeleton mt-2 h-3 w-4/5 bg-slate-200/70" />
        </div>
      ))}
    </div>
  );
}
