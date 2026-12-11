import { useRef, useState } from 'react';
import { useModal } from '../components/useModal';
import { localDay } from '../lib/format';
import { canSubmit } from './queue';
import type { SubmitInput } from './types';

/** "Mark as submitted": needs a confirmation number/message OR the explicit checkbox, plus the date. */
export function SubmitDialog({ title, duplicateWarning, onCancel, onSubmit }: { title: string; duplicateWarning: string | null; onCancel: () => void; onSubmit: (s: SubmitInput) => void }) {
  const ref = useRef<HTMLFormElement>(null);
  const [s, setS] = useState<SubmitInput>({ confirmation: '', confirmed: false, date: localDay(new Date()) });
  useModal(ref, true, onCancel);
  const [notDup, setNotDup] = useState(false);
  const ok = canSubmit(s) && (!duplicateWarning || notDup);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="scrim absolute inset-0" onClick={onCancel} aria-hidden="true" />
      <form
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Mark as submitted"
        tabIndex={-1}
        className="card relative flex max-h-[90vh] w-full max-w-md flex-col gap-3 overflow-y-auto outline-none"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onSubmit(s);
        }}
      >
        <h2 className="text-lg font-semibold tracking-tight">Mark as submitted</h2>
        <p className="break-words text-sm text-slate-600 dark:text-slate-400">{title}</p>
        {duplicateWarning && (
          <p role="alert" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            {duplicateWarning}
          </p>
        )}
        {duplicateWarning && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-indigo-600" checked={notDup} onChange={(e) => setNotDup(e.target.checked)} />
            <span>This is not a duplicate</span>
          </label>
        )}
        <div>
          <label htmlFor="submit-confirmation" className="label">
            Confirmation number or message
          </label>
          <textarea id="submit-confirmation" className="input min-h-16" maxLength={1000} value={s.confirmation} onChange={(e) => setS({ ...s, confirmation: e.target.value })} />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-indigo-600" checked={s.confirmed} onChange={(e) => setS({ ...s, confirmed: e.target.checked })} />
          <span>I confirm I submitted it</span>
        </label>
        <div>
          <label htmlFor="submit-date" className="label">
            Date submitted
          </label>
          <input id="submit-date" type="date" className="input" value={s.date} max={localDay(new Date())} onChange={(e) => setS({ ...s, date: e.target.value })} />
        </div>
        {!ok && <p className="text-xs text-slate-500">Enter the confirmation or tick the checkbox, and pick the date.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!ok}>
            Mark submitted
          </button>
        </div>
      </form>
    </div>
  );
}
