import { COMPONENT_STATUS_TONE, toneOf, type BadgeTone } from '../lib/badge';
import { COMPONENT_KEYS, FLAG_LABELS, INELIGIBLE_FLAGS, type Breakdown } from '../lib/match';
import { Badge } from './Badge';
import { ScoreBadge } from './ui';

export function MatchView({ score, category, ineligible, breakdown }: { score: number; category: string; ineligible: boolean; breakdown: Breakdown }) {
  const unknowns = COMPONENT_KEYS.filter((k) => breakdown.components[k]?.status === 'unknown');
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ScoreBadge score={score} category={category} />
        {ineligible && <Badge tone="danger">Ineligible</Badge>}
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
                  <Badge tone={toneOf(COMPONENT_STATUS_TONE, c.status)}>{c.status}</Badge>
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
          <SkillList items={breakdown.matched_skills} tone="success" empty="None" />
        </div>
        <div>
          <h3 className="mb-1 font-medium">Missing skills</h3>
          <SkillList items={breakdown.missing_skills} tone="danger" empty="None" />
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
                <Badge as="li" key={f} wrap tone={INELIGIBLE_FLAGS.includes(f) ? 'solid-danger' : 'warn'}>
                  {FLAG_LABELS[f] ?? f}
                </Badge>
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
                <Badge as="li" key={k} wrap tone="neutral" title={breakdown.components[k].detail}>
                  {k}: {breakdown.components[k].detail}
                </Badge>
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

function SkillList({ items, tone, empty }: { items: string[]; tone: BadgeTone; empty: string }) {
  if (!items.length) return <p className="text-slate-500">{empty}</p>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((s) => (
        <Badge as="li" key={s} wrap tone={tone}>
          {s}
        </Badge>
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
