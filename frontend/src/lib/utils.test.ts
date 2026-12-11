import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { csvCell, toCsv } from './csv';
import { dedupKey, norm, normCompany } from './dedup';
import { MAX_RESUME_BYTES, RESUME_TYPES, validateResume } from './upload';
import { safeHttpUrl } from './url';
import { buildSearchLinks, PORTALS } from './searchLinks';
import { validatePrefs } from './prefs';
import { DEFAULT_PREFS } from './types';

describe('csv escaping', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell('cr\r')).toBe('"cr\r"');
    expect(csvCell(' padded ')).toBe('" padded "');
  });
  it('null/undefined -> empty, numbers and arrays', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(42)).toBe('42');
    expect(csvCell(['a', 'b'])).toBe('a; b');
  });
  it('neutralises spreadsheet formulas', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM')).toBe("'@SUM");
  });
  it('builds rows with header and CRLF', () => {
    const csv = toCsv([{ a: 'x', b: 'y,z' }], [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }]);
    expect(csv).toBe('A,B\r\nx,"y,z"\r\n');
  });
});

describe('dedup key', () => {
  it('normalizes', () => {
    expect(norm('  ACME, Inc. ')).toBe('acme inc');
    expect(norm('Sr. Java Dev (Remote)')).toBe('sr java dev remote');
    expect(norm(null)).toBe('');
    expect(norm('Java_Dev  Ü')).toBe('java dev ü');
    expect(norm('ＡＣＭＥ')).toBe('acme'); // NFKC full-width
  });
  it('drops trailing legal suffixes from company only, keeping one token', () => {
    expect(normCompany('ACME Pvt. Ltd.')).toBe('acme');
    expect(normCompany('Foo Bar Inc')).toBe('foo bar');
    expect(normCompany('Co')).toBe('co');
    expect(normCompany('Co Ltd')).toBe('co');
    expect(norm('Ltd')).toBe('ltd');
  });
  it('matches the Python reference key (job_sources.normalize.dedup_key)', async () => {
    // python -c "from job_sources.normalize import dedup_key; print(dedup_key('ACME Pvt. Ltd.','Sr. Java_Dev','Bengaluru, India'))"
    expect(await dedupKey('ACME Pvt. Ltd.', 'Sr. Java_Dev', 'Bengaluru, India')).toBe('0537b3bbbe3eebe82fed58a5e23718921a775bc79940c81d721cbc687672566b');
  });
  it('sha256 hex of norm(company)|norm(title)|norm(location)', async () => {
    const want = createHash('sha256').update('acme|java developer|bengaluru india').digest('hex');
    expect(await dedupKey('ACME Inc.', 'Java  Developer!', 'Bengaluru, India')).toBe(want);
    expect(await dedupKey('acme', 'java developer', 'bengaluru india')).toBe(want);
    const noLoc = createHash('sha256').update('acme|dev|').digest('hex');
    expect(await dedupKey('Acme', 'Dev', null)).toBe(noLoc);
  });
});

describe('resume upload validation', () => {
  const f = (name: string, type: string, size: number) => ({ name, type, size });
  it('accepts pdf and docx with matching MIME within 5 MB', () => {
    expect(validateResume(f('cv.pdf', RESUME_TYPES.pdf, 1000))).toMatchObject({ ok: true, ext: 'pdf' });
    expect(validateResume(f('CV.DOCX', RESUME_TYPES.docx, MAX_RESUME_BYTES))).toMatchObject({ ok: true, ext: 'docx' });
  });
  it('rejects wrong extension, mismatched MIME, empty and oversize files', () => {
    expect(validateResume(f('cv.doc', 'application/msword', 1000)).ok).toBe(false);
    expect(validateResume(f('cv.exe', 'application/pdf', 1000)).ok).toBe(false);
    expect(validateResume(f('cv.pdf', 'text/html', 1000)).ok).toBe(false);
    expect(validateResume(f('cv.pdf', RESUME_TYPES.docx, 1000)).ok).toBe(false);
    expect(validateResume(f('cv.pdf', RESUME_TYPES.pdf, 0)).ok).toBe(false);
    expect(validateResume(f('cv.pdf', RESUME_TYPES.pdf, MAX_RESUME_BYTES + 1)).error).toMatch(/5 MB/);
    expect(validateResume(f('pdf', RESUME_TYPES.pdf, 10)).ok).toBe(false);
  });
});

describe('urls', () => {
  it('only http(s)', () => {
    expect(safeHttpUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
  });
});

describe('search links', () => {
  it('one link per portal per role, all https and encoded', () => {
    const links = buildSearchLinks({ target_roles: ['java developer', 'backend & api'], locations: ['India'], work_modes: ['remote'], min_experience: 2 });
    expect(links).toHaveLength(PORTALS.length * 2);
    expect(links.every((l) => l.url.startsWith('https://'))).toBe(true);
    expect(links.find((l) => l.portal === 'LinkedIn' && l.role === 'backend & api')!.url).toContain('backend%20%26%20api');
  });
});

describe('preferences validation', () => {
  it('accepts defaults and rejects bad values', () => {
    expect(validatePrefs(DEFAULT_PREFS)).toBeNull();
    expect(validatePrefs({ ...DEFAULT_PREFS, min_experience: 6, max_experience: 2 })).toMatch(/Min/);
    expect(validatePrefs({ ...DEFAULT_PREFS, daily_discover_limit: 5000 })).toMatch(/limit/);
    expect(validatePrefs({ ...DEFAULT_PREFS, greenhouse_boards: ['bad slug!'] })).toMatch(/slug/);
    expect(validatePrefs({ ...DEFAULT_PREFS, salary_currency: 'rupees' })).toMatch(/Currency/);
  });
});
