// Phase 3/4 routes for the lead to wire inside <Route element={<Layout />}> (paths are relative, like App.tsx).
import type { ReactElement } from 'react';
import { ActivityPage } from './ActivityPage';
import { AnswersPage } from './AnswersPage';
import { ApplicationQueuePage } from './ApplicationQueuePage';
import { CompaniesPage } from './CompaniesPage';
import { NotificationsPage } from './Notifications';
import { P3_PATHS } from './paths';
import { ReportsPage } from './ReportsPage';

export interface Phase3Route {
  path: string;
  label: string;
  element: ReactElement;
  /** false = route only (no sidebar entry). */
  nav: boolean;
}

export const phase3Routes: Phase3Route[] = [
  { path: P3_PATHS.queue, label: 'Application queue', element: <ApplicationQueuePage />, nav: true },
  { path: P3_PATHS.answers, label: 'Screening answers', element: <AnswersPage />, nav: true },
  { path: P3_PATHS.companies, label: 'Companies', element: <CompaniesPage />, nav: true },
  { path: P3_PATHS.reports, label: 'Daily reports', element: <ReportsPage />, nav: true },
  { path: P3_PATHS.notifications, label: 'Notifications', element: <NotificationsPage />, nav: true },
  { path: P3_PATHS.activity, label: 'Activity', element: <ActivityPage />, nav: true },
];
