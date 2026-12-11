import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppContext, type Toast, type ToastKind } from './context';
import type { DataApi } from '../lib/data';
import type { Session } from '../lib/types';

export function AppProvider({ api, initialSession, children }: { api: DataApi; initialSession: Session | null; children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(initialSession);
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => api.onAuthChange(setSession), [api]);

  // Black-only app: the `dark` class is always on (also set in index.html).
  useEffect(() => {
    document.documentElement.classList.add('dark');
  }, []);

  const toast = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const value = useMemo(
    () => ({ api, session, toast }),
    [api, session, toast],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`rounded-lg px-4 py-3 text-sm text-white shadow-lg ${t.kind === 'error' ? 'bg-rose-600' : t.kind === 'success' ? 'bg-emerald-600' : 'bg-slate-800'}`}
          >
            {t.text}
            <button className="tap-target float-right ml-2 opacity-80 hover:opacity-100" aria-label="Dismiss notification" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>
              ×
            </button>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}
