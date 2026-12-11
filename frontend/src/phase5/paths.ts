// Route paths (relative to the app root, as in App.tsx). The lead wires them via phase5Routes.
export const P5_PATHS = {
  interviews: 'interviews',
  prep: 'interview-prep',
  emails: 'email-import',
  analytics: 'analytics',
  recommended: 'recommended',
  remote: 'remote',
} as const;

export const prepUrl = (applicationId: string) => `/${P5_PATHS.prep}?app=${encodeURIComponent(applicationId)}`;
export const interviewsUrl = (applicationId?: string) => `/${P5_PATHS.interviews}${applicationId ? `?app=${encodeURIComponent(applicationId)}` : ''}`;
