// Route paths (relative to the app root, as in App.tsx). The lead wires them via phase3Routes.
export const P3_PATHS = {
  companies: 'companies',
  notifications: 'notifications',
  reports: 'reports',
  activity: 'activity',
  queue: 'applications/queue',
  answers: 'answers',
} as const;

export const companyUrl = (id: string) => `/companies?id=${encodeURIComponent(id)}`;
