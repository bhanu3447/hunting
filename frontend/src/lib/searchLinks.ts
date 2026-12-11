// Tier 2 portals: parameterized search URLs only (guided manual — never automated / scraped).
export interface SearchLinkPrefs {
  target_roles: string[];
  locations: string[];
  work_modes: string[];
  min_experience: number;
}

export interface SearchLink {
  portal: string;
  role: string;
  url: string;
}

const enc = encodeURIComponent;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

type Builder = (role: string, loc: string, remote: boolean, exp: number) => string;

export const PORTALS: { name: string; build: Builder }[] = [
  {
    name: 'LinkedIn',
    build: (r, l, remote) =>
      `https://www.linkedin.com/jobs/search/?keywords=${enc(r)}&location=${enc(l)}${remote ? '&f_WT=2' : ''}&sortBy=DD`,
  },
  {
    name: 'Naukri',
    build: (r, l, remote, e) =>
      `https://www.naukri.com/${slug(r)}-jobs${remote ? '' : `-in-${slug(l)}`}?k=${enc(r)}${remote ? '&wfhType=2' : `&l=${enc(l)}`}&experience=${e}`,
  },
  { name: 'Instahyre', build: (r) => `https://www.instahyre.com/search-jobs/?q=${enc(r)}` },
  { name: 'Cutshort', build: (r) => `https://cutshort.io/jobs?keywords=${enc(r)}` },
  { name: 'Wellfound', build: (r, _l, remote) => `https://wellfound.com/role/${remote ? 'r/' : ''}${slug(r)}` },
  { name: 'Hirist', build: (r) => `https://www.hirist.tech/search/${slug(r)}` },
  { name: 'Foundit', build: (r, l) => `https://www.foundit.in/srp/results?query=${enc(r)}&locations=${enc(l)}` },
  {
    name: 'Indeed',
    build: (r, l, remote) => `https://in.indeed.com/jobs?q=${enc(r)}&l=${enc(remote ? 'Remote' : l)}&sort=date`,
  },
];

export function buildSearchLinks(p: SearchLinkPrefs): SearchLink[] {
  const roles = p.target_roles.filter((r) => r.trim()).length ? p.target_roles.filter((r) => r.trim()) : ['Software Engineer'];
  const loc = p.locations.find((l) => l.trim()) ?? 'India';
  const remote = p.work_modes.includes('remote');
  const out: SearchLink[] = [];
  for (const portal of PORTALS) for (const role of roles) out.push({ portal: portal.name, role, url: portal.build(role.trim(), loc.trim(), remote, Math.max(0, Math.floor(p.min_experience))) });
  return out;
}
