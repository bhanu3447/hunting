import { useState, type FormEvent } from 'react';
import { useApp } from '../app/context';
import { InfinityMark } from '../components/icons';
import { DemoBadge, Field } from '../components/ui';
import { errorMessage } from '../lib/data';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function Login() {
  const { api, toast } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mock = api.mode === 'mock';

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (ok) toast(ok, 'success');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const validEmail = EMAIL_RE.test(email.trim());
  const onPassword = (e: FormEvent) => {
    e.preventDefault();
    if (!validEmail || !password) return setError('Enter a valid email and password');
    run(() => api.signInWithPassword(email.trim(), password));
  };

  return (
    <div className="grid min-h-screen place-items-center p-4">
      <div className="relative w-full max-w-md">
        <div className="hero-glow" aria-hidden="true" />
        <div className="card !p-8 sm:!p-10">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="mb-5 grid h-20 w-20 place-content-center rounded-3xl border border-white/10 bg-white/5 shadow-[0_0_60px_-10px_rgba(124,92,255,0.8)]">
            <InfinityMark size={52} />
          </span>
          <h1 className="gradient-text text-3xl font-semibold tracking-tight sm:text-4xl">Sign in to Hunting</h1>
          <p className="mt-2 text-sm text-slate-400">Your personal AI job hunter. Discover, score and track roles in one calm place.</p>
          {mock && <span className="mt-4"><DemoBadge /></span>}
        </div>
        {mock ? (
          <div className="space-y-3 text-sm">
            <p className="text-center leading-relaxed text-slate-400">
              Supabase is not configured (<code>VITE_SUPABASE_URL</code> / <code>VITE_SUPABASE_ANON_KEY</code>). You can explore the app with fake demo data stored only in this browser.
            </p>
            <button className="btn-primary w-full !py-2.5" disabled={busy} onClick={() => run(() => api.signInDemo())}>
              Continue in demo mode
            </button>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={onPassword} noValidate>
            <Field label="Email">
              {(id) => <input id={id} type="email" autoComplete="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} />}
            </Field>
            <Field label="Password">
              {(id) => (
                <input id={id} type="password" autoComplete="current-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
              )}
            </Field>
            <button type="submit" className="btn-primary w-full" disabled={busy}>
              Sign in
            </button>
            <button
              type="button"
              className="btn-secondary w-full"
              disabled={busy || !validEmail}
              onClick={() => run(() => api.signInWithMagicLink(email.trim()), 'Magic link sent — check your email')}
            >
              Email me a magic link
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
            {error}
          </p>
        )}
        </div>
      </div>
    </div>
  );
}
