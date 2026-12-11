import { useMemo } from 'react';
import { useApp } from '../app/context';
import { createPhase2Api, type Phase2Api } from './api';

/** Phase 2 API in the same mode as the Phase 1 DataApi (Supabase or DEMO mock). */
export function usePhase2Api(): Phase2Api {
  const { api } = useApp();
  return useMemo(() => createPhase2Api(api.mode), [api.mode]);
}

export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

/** Only the preview is printed (window.print → "Save as PDF"). */
export const PRINT_ROOT_ID = 'p2-print-root';
export const PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  #${PRINT_ROOT_ID}, #${PRINT_ROOT_ID} * { visibility: visible !important; }
  #${PRINT_ROOT_ID} { position: absolute; inset: 0 auto auto 0; width: 100%; padding: 0; border: 0; box-shadow: none; background: #fff; color: #000; }
}`;
