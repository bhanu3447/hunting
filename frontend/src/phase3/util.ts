import { useMemo } from 'react';
import { useApp } from '../app/context';
import { createPhase3Api, type Phase3Api } from './api';

/** Phase 3 API in the same mode as the Phase 1 DataApi (Supabase or DEMO mock). */
export function usePhase3Api(): Phase3Api {
  const { api } = useApp();
  return useMemo(() => createPhase3Api(api), [api]);
}

/** Tells the header bell to refresh its unread count. */
export const NOTIFICATIONS_EVENT = 'hunting:notifications-changed';
export const notifyNotificationsChanged = () => window.dispatchEvent(new Event(NOTIFICATIONS_EVENT));
