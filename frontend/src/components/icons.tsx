import { useId, type ReactNode } from 'react';

const INF = 'M12 12c-1.8-2.4-3.4-4-5.5-4a4 4 0 0 0 0 8c2.1 0 3.7-1.6 5.5-4s3.4-4 5.5-4a4 4 0 0 1 0 8c-2.1 0-3.7-1.6-5.5-4z';

const PATHS: Record<string, ReactNode> = {
  dashboard: <path d="M4 4h6v7H4zM14 4h6v4h-6zM14 12h6v8h-6zM4 15h6v5H4z" />,
  jobs: <path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" />,
  import: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14" />,
  saved: <path d="M7 4h10v16l-5-3.5L7 20z" />,
  tracker: <path d="M5 5h4v14H5zM10 5h4v9h-4zM15 5h4v6h-4z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.5-4.5" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20c.8-3.6 3.7-5.5 7.5-5.5s6.7 1.9 7.5 5.5" />
    </>
  ),
  preferences: <path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4" />,
  resume: <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />,
  queue: <path d="M5 6h14M5 12h14M5 18h9" />,
  answers: <path d="M4 5h16v11H9l-5 4zM8 10h8" />,
  companies: <path d="M5 20V4h9v16M14 9h5v11M8 8h3M8 12h3M8 16h3M3 20h18" />,
  reports: <path d="M5 4h14v16H5zM9 16v-4M12 16V8M15 16v-6" />,
  notifications: <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4" />,
  activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  interviews: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="1" />
      <path d="M4 10h16M8 3v4M16 3v4" />
    </>
  ),
  prep: <path d="M12 4 2.5 9 12 14l9.5-5zM6 11.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.5" />,
  email: <path d="M3.5 6h17v12h-17zM3.5 7l8.5 6.5L20.5 7" />,
  analytics: <path d="M4 20h16M7 16v-4M12 16V6M17 16v-7" />,
  recommended: <path d="m12 4 2.4 5 5.4.7-4 3.7 1 5.4L12 16.2 7.2 18.8l1-5.4-4-3.7 5.4-.7z" />,
  remote: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.3 3.5 8.5s-1 6-3.5 8.5C9.5 18 8.5 15.2 8.5 12S9.5 6 12 3.5" />
    </>
  ),
  usage: (
    <>
      <path d="M5 17a8 8 0 1 1 14 0" />
      <path d="m12 14 4-5" />
    </>
  ),
  fallback: <circle cx="12" cy="12" r="3" />,
};

const BY_LABEL: Record<string, string> = {
  'Dashboard': 'dashboard', 'Jobs': 'jobs', 'Import job': 'import', 'Saved jobs': 'saved', 'Tracker': 'tracker',
  'Search links': 'search', 'Profile': 'profile', 'Preferences': 'preferences', 'Master resume': 'resume',
  'Resume builder': 'resume', 'Resume history': 'resume', 'AI usage': 'usage', 'Application queue': 'queue',
  'Screening answers': 'answers', 'Companies': 'companies', 'Daily reports': 'reports',
  'Notifications': 'notifications', 'Activity': 'activity', 'Interviews': 'interviews', 'Interview prep': 'prep',
  'Email import': 'email', 'Analytics': 'analytics', 'Recommended jobs': 'recommended', 'Remote jobs': 'remote',
};

export function NavIcon({ label, size = 18 }: { label: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      {PATHS[BY_LABEL[label] ?? 'fallback']}
    </svg>
  );
}

export function InfinityMark({ size = 32 }: { size?: number }) {
  const gid = `inf-${useId().replace(/:/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset="1" stopColor="#7c5cff" />
        </linearGradient>
      </defs>
      <path d={INF} stroke={`url(#${gid})`} strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
