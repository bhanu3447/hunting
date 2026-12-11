import { createContext, useContext } from 'react';
import type { DataApi } from '../lib/data';
import type { Session } from '../lib/types';

export type ToastKind = 'success' | 'error' | 'info';
export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

export interface AppCtx {
  api: DataApi;
  session: Session | null;
  toast: (text: string, kind?: ToastKind) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
}

export const AppContext = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}
