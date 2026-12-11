// Route paths (relative to the app root, as in App.tsx). The lead wires them via phase2Routes.
export const P2_PATHS = {
  master: 'resume',
  builder: 'resume/builder',
  builderJob: 'resume/builder/:jobId',
  history: 'resume/history',
  usage: 'usage',
} as const;

export const builderUrl = (jobId: string, versionId?: string) =>
  `/resume/builder/${encodeURIComponent(jobId)}${versionId ? `?v=${encodeURIComponent(versionId)}` : ''}`;
