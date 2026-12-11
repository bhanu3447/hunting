import type { Application } from '../lib/types';
import { statusLabel } from '../lib/types';

/** Application picker (company — title · status). */
export function ApplicationSelect({ id, apps, value, onChange, allowEmpty = 'Select an application…' }: { id: string; apps: Application[]; value: string; onChange: (v: string) => void; allowEmpty?: string | false }) {
  return (
    <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty !== false && <option value="">{allowEmpty}</option>}
      {apps.map((a) => (
        <option key={a.id} value={a.id}>
          {a.company_name} — {a.job_title} · {statusLabel(a.status)}
        </option>
      ))}
    </select>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums font-medium">{v}%</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div className="h-full rounded-full bg-indigo-600 transition-all dark:bg-indigo-400" style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}
