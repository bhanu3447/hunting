import { useMemo } from 'react';
import { useApp } from '../app/context';
import { createPhase5Api, type Phase5Api } from './api';

/** Phase 5 API in the same mode as the Phase 1 DataApi (Supabase or DEMO mock). */
export function usePhase5Api(): Phase5Api {
  const { api } = useApp();
  return useMemo(() => createPhase5Api(api.mode), [api.mode]);
}

/** Download without the CSV BOM (calendar apps dislike it). */
export function downloadFile(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** `<input type="datetime-local">` value (local time) -> UTC ISO, or null when empty/invalid. */
export function localInputToUtc(v: string): string | null {
  if (!v) return null;
  const d = new Date(v); // no zone suffix -> parsed as local time
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** UTC ISO -> `datetime-local` value in local time. */
export function utcToLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
