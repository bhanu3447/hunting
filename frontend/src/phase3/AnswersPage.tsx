import { useState } from 'react';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, PageHeader } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { errorMessage } from '../lib/data';
import { ConfirmDialog } from '../phase2/components';
import type { AnswerInput, CandidateAnswer } from './types';
import { SensitiveChip } from './components';
import { usePhase3Api } from './util';

const EMPTY: AnswerInput = { question_key: '', question: '', answer: '', sensitive: false };
const SUGGESTED_KEYS = ['notice_period', 'current_ctc', 'expected_ctc', 'work_authorization_india', 'relocation', 'linkedin_url'];


function AnswerForm({ initial, id, onDone }: { initial: AnswerInput; id?: string; onDone: () => void }) {
  const api3 = usePhase3Api();
  const { toast } = useApp();
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<AnswerInput>) => setF((x) => ({ ...x, ...patch }));
  const valid = f.question_key.trim() && f.question.trim() && f.answer.trim();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    try {
      await api3.saveAnswer({ ...f, question: f.question.trim(), answer: f.answer.trim() }, id);
      toast('Answer saved', 'success');
      if (!id) setF(EMPTY);
      onDone();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const pfx = id ?? 'new';
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label={id ? 'Edit answer' : 'New answer'}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${pfx}-key`} className="label">
            Key
          </label>
          <input id={`${pfx}-key`} className="input" list="answer-keys" value={f.question_key} maxLength={60} onChange={(e) => set({ question_key: e.target.value })} placeholder="notice_period" />
        </div>
        <div>
          <label htmlFor={`${pfx}-q`} className="label">
            Question
          </label>
          <input id={`${pfx}-q`} className="input" value={f.question} maxLength={300} onChange={(e) => set({ question: e.target.value })} />
        </div>
      </div>
      <div>
        <label htmlFor={`${pfx}-a`} className="label">
          Answer
        </label>
        <textarea id={`${pfx}-a`} className="input min-h-20" value={f.answer} maxLength={2000} onChange={(e) => set({ answer: e.target.value })} />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-indigo-600" checked={f.sensitive} onChange={(e) => set({ sensitive: e.target.checked })} />
        <span>Sensitive (salary, legal, personal) — kept for reference only, never filled into applications</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" type="submit" disabled={busy || !valid}>
          {id ? 'Save' : 'Add answer'}
        </button>
        {id && (
          <button type="button" className="btn-secondary" onClick={onDone}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export function AnswersPage() {
  const { api, toast } = useApp();
  const api3 = usePhase3Api();
  const state = useAsync(() => api3.listAnswers(), api.mode);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CandidateAnswer | null>(null);

  if (state.error) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.data) return <Skeleton />;
  const answers = state.data;
  const remove = async (a: CandidateAnswer) => {
    setDeleting(null);
    try {
      await api3.deleteAnswer(a.id);
      state.reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <div>
      <PageHeader title="Screening answers" subtitle="Reusable answers for application forms. Sensitive ones are never auto-filled." actions={api.mode === 'mock' ? <DemoBadge /> : undefined} />
      <datalist id="answer-keys">
        {SUGGESTED_KEYS.map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
      <section className="card mb-4">
        <h2 className="mb-3 text-base font-semibold tracking-tight">Add an answer</h2>
        <AnswerForm initial={EMPTY} onDone={state.reload} />
      </section>
      {answers.length === 0 ? (
        <EmptyState title="No saved answers yet" />
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Saved answers">
          {answers.map((a) => (
            <li key={a.id} className={`card min-w-0 p-3 ${a.sensitive ? 'border-rose-300 dark:border-rose-900' : ''}`}>
              {editing === a.id ? (
                <AnswerForm
                  id={a.id}
                  initial={{ question_key: a.question_key, question: a.question, answer: a.answer, sensitive: a.sensitive }}
                  onDone={() => {
                    setEditing(null);
                    state.reload();
                  }}
                />
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <code className="break-all">{a.question_key}</code>
                      {a.sensitive && <SensitiveChip />}
                    </p>
                    <p className="mt-1 break-words font-medium">{a.question}</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-600 dark:text-slate-400">{a.answer}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button className="btn-secondary" onClick={() => setEditing(a.id)} aria-label={`Edit ${a.question_key}`}>
                      Edit
                    </button>
                    <button className="btn-ghost text-rose-600" onClick={() => setDeleting(a)} aria-label={`Delete ${a.question_key}`}>
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={deleting !== null} title="Delete this answer?" confirmLabel="Delete" onCancel={() => setDeleting(null)} onConfirm={() => deleting && remove(deleting)}>
        {deleting?.question}
      </ConfirmDialog>
    </div>
  );
}
