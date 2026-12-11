import { useState, type FormEvent } from 'react';
import { useApp } from '../app/context';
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
      <div className="card w-full max-w-sm">
        <div className="mb-5 flex items-center justify-between">
          <h1 className="text-xl font-semibold">Sign in to Hunting</h1>
          {mock && <DemoBadge />}
        </div>
        {mock ? (
          <div className="space-y-3 text-sm">
            <p className="text-slate-600 dark:text-slate-400">
              Supabase is not configured (<code>VITE_SUPABASE_URL</code> / <code>VITE_SUPABASE_ANON_KEY</code>). You can explore the app with fake demo data stored only in this browser.
            </p>
            <button className="btn-primary w-full" disabled={busy} onClick={() => run(() => api.signInDemo())}>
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
          <p role="alert" className="mt-3 text-sm text-rose-600">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
