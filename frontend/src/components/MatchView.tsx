import { COMPONENT_KEYS, FLAG_LABELS, INELIGIBLE_FLAGS, type Breakdown, type ComponentStatus } from '../lib/match';
import { ScoreBadge } from './ui';

const STATUS_CLASS: Record<ComponentStatus, string> = {
  match: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  partial: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
  mismatch: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
  unknown: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

export function MatchView({ score, category, ineligible, breakdown }: { score: number; category: string; ineligible: boolean; breakdown: Breakdown }) {
  const unknowns = COMPONENT_KEYS.filter((k) => breakdown.components[k]?.status === 'unknown');
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ScoreBadge score={score} category={category} />
        {ineligible && <span className="badge badge-danger">Ineligible</span>}
        <span className="text-xs text-slate-500">Estimated compatibility — not an employer ATS score.</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-white/10">
      <table className="table-premium w-full min-w-[420px] text-left">
        <caption className="sr-only">Score components</caption>
        <thead className="text-xs uppercase text-slate-500">
          <tr>
            <th className="py-1">Component</th>
            <th className="py-1">Score</th>
            <th className="py-1">Status</th>
            <th className="py-1">Detail</th>
          </tr>
        </thead>
        <tbody>
          {COMPONENT_KEYS.map((k) => {
            const c = breakdown.components[k];
            if (!c) return null;
            return (
              <tr key={k} className="border-t border-slate-100 dark:border-slate-800">
                <td className="py-1.5 pr-2 capitalize">{k}</td>
                <td className="py-1.5 pr-2 tabular-nums">{Math.round(c.score)}</td>
                <td className="py-1.5 pr-2">
                  <span className={`chip ${STATUS_CLASS[c.status]}`}>{c.status}</span>
                </td>
                <td className="py-1.5 text-slate-600 dark:text-slate-400">{c.detail}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <h3 className="mb-1 font-medium">Matched skills</h3>
          <SkillList items={breakdown.matched_skills} cls="bg-emerald-50 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200" empty="None" />
        </div>
        <div>
          <h3 className="mb-1 font-medium">Missing skills</h3>
          <SkillList items={breakdown.missing_skills} cls="bg-rose-50 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200" empty="None" />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <h3 className="mb-1 font-medium">Negative flags</h3>
          {breakdown.flags.length === 0 ? (
            <p className="text-slate-500">None</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5" aria-label="Negative flags">
              {breakdown.flags.map((f) => (
                <li key={f} className={`chip ${INELIGIBLE_FLAGS.includes(f) ? 'bg-rose-600 text-white' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200'}`}>
                  {FLAG_LABELS[f] ?? f}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="mb-1 font-medium">Unknown (not negative)</h3>
          {unknowns.length === 0 ? (
            <p className="text-slate-500">Nothing unknown</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5" aria-label="Unknown information">
              {unknowns.map((k) => (
                <li key={k} className={`chip ${STATUS_CLASS.unknown}`} title={breakdown.components[k].detail}>
                  {k}: {breakdown.components[k].detail}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Reasons title="Reasons to apply" items={breakdown.reasons_apply} />
        <Reasons title="Reasons to avoid" items={breakdown.reasons_avoid} />
      </div>
      <p>
        <span className="font-medium">Next action: </span>
        {breakdown.next_action}
      </p>
    </div>
  );
}

function SkillList({ items, cls, empty }: { items: string[]; cls: string; empty: string }) {
  if (!items.length) return <p className="text-slate-500">{empty}</p>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((s) => (
        <li key={s} className={`chip ${cls}`}>
          {s}
        </li>
      ))}
    </ul>
  );
}

function Reasons({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="mb-1 font-medium">{title}</h3>
      {items.length === 0 ? (
        <p className="text-slate-500">None</p>
      ) : (
        <ul className="list-disc space-y-0.5 pl-5 text-slate-700 dark:text-slate-300">
          {items.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
