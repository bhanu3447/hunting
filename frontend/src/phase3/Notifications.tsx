import { Badge } from '../components/Badge';
import { TAP_LINK_CLASS } from '../lib/tap';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, PageHeader } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { errorMessage } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { hashRoute, NOTIFICATION_KIND_LABEL } from './labels';
import { P3_PATHS } from './paths';
import { unreadCount } from './timeline';
import { NOTIFICATIONS_EVENT, notifyNotificationsChanged, usePhase3Api } from './util';

/** Header bell: unread count, links to the notifications page. Refreshes on navigation and after mark-read. */
export function NotificationsBell() {
  const api3 = usePhase3Api();
  const { pathname } = useLocation();
  const state = useAsync(() => api3.listNotifications(), `${api3.mode}|${pathname}`);
  const { reload } = state;
  useEffect(() => {
    window.addEventListener(NOTIFICATIONS_EVENT, reload);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, reload);
  }, [reload]);
  const n = state.data ? unreadCount(state.data) : 0;
  return (
    <Link to={`/${P3_PATHS.notifications}`} className="btn-ghost relative" aria-label={`Notifications, ${n} unread`}>
      <span aria-hidden="true">🔔</span>
      {n > 0 && (
        <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-rose-600 px-1 text-center text-[10px] font-bold leading-5 text-white">
          {n > 99 ? '99+' : n}
        </span>
      )}
    </Link>
  );
}

export function NotificationsPage() {
  const { api, toast } = useApp();
  const api3 = usePhase3Api();
  const state = useAsync(() => api3.listNotifications(), api.mode);

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
      state.reload();
      notifyNotificationsChanged();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  if (state.error) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.data) return <Skeleton />;
  const list = state.data;
  const unread = unreadCount(list);

  return (
    <div>
      <PageHeader
        title="Notifications"
        subtitle={`${unread} unread`}
        actions={
          <>
            {api.mode === 'mock' && <DemoBadge />}
            <button className="btn-secondary" disabled={unread === 0} onClick={() => run(() => api3.markAllRead())}>
              Mark all read
            </button>
          </>
        }
      />
      {list.length === 0 ? (
        <EmptyState title="No notifications yet" />
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Notifications">
          {list.map((n) => {
            const to = hashRoute(n.link);
            return (
              <li key={n.id} className={`card flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between ${n.read_at ? '' : 'border-indigo-300 dark:border-violet-400/60'}`}>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    {!n.read_at && <Badge tone="violet">Unread</Badge>}
                    <span>{NOTIFICATION_KIND_LABEL[n.kind] ?? n.kind}</span>
                    <span>{fmtDateTime(n.created_at)}</span>
                  </p>
                  <p className="mt-1 break-words font-medium">{to ? <Link to={to} onClick={() => !n.read_at && run(() => api3.markRead(n.id))} className={`hover:underline ${TAP_LINK_CLASS}`}>{n.title}</Link> : n.title}</p>
                  {n.body && <p className="mt-1 break-words text-sm text-slate-600 dark:text-slate-400">{n.body}</p>}
                </div>
                {!n.read_at && (
                  <button className="btn-ghost shrink-0 self-start" onClick={() => run(() => api3.markRead(n.id))} aria-label={`Mark read: ${n.title}`}>
                    Mark read
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
