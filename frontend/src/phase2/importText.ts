// Pasted resume text / DOCX → StructuredResume draft (heuristic; the user reviews and confirms in the editor).
// PDF text is read with pdf.js (dynamic import, only when a PDF is chosen).
import type { EducationEntry, ExperienceEntry, ProjectEntry, StructuredResume } from './types';
import { EMPTY_RESUME } from './types';

type Section = 'header' | 'summary' | 'skills' | 'experience' | 'projects' | 'education' | 'certifications';

const HEADERS: [Section, RegExp][] = [
  ['summary', /^(professional\s+)?(summary|profile|objective|about me)$/],
  ['skills', /^(technical\s+|key\s+|core\s+)?(skills|competencies|technologies|tech stack)$/],
  ['experience', /^(work\s+|professional\s+)?(experience|employment( history)?|work history)$/],
  ['projects', /^(key\s+|personal\s+)?projects$/],
  ['education', /^(education|academics?|qualifications?)$/],
  ['certifications', /^(certifications?|certificates|licenses)$/],
];

const BULLET_RE = /^\s*[•\-*–·▪●]\s*/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE = String.raw`(?:[A-Za-z]{3,9}\.?\s+\d{4}|\d{4}[-/]\d{1,2}|\d{1,2}[-/]\d{4}|\d{4})`;
const RANGE_RE = new RegExp(String.raw`(${DATE})\s*(?:-|–|—|to)\s*(${DATE}|present|current|now)`, 'i');

/** "Jan 2021" | "2021-01" | "01/2021" → "2021-01"; bare year kept as is; present → "Present". */
export function normDate(s: string): string {
  const t = s.trim().toLowerCase().replace('.', '');
  if (/^(present|current|now)$/.test(t)) return 'Present';
  let m = t.match(/^([a-z]{3,9})\s+(\d{4})$/);
  if (m && MONTHS.includes(m[1].slice(0, 3))) return `${m[2]}-${String(MONTHS.indexOf(m[1].slice(0, 3)) + 1).padStart(2, '0')}`;
  if ((m = t.match(/^(\d{4})[-/](\d{1,2})$/))) return `${m[1]}-${m[2].padStart(2, '0')}`;
  if ((m = t.match(/^(\d{1,2})[-/](\d{4})$/))) return `${m[2]}-${m[1].padStart(2, '0')}`;
  return s.trim();
}

function headerOf(line: string): Section | null {
  const t = line.toLowerCase().replace(/[:\s]+$/, '').trim();
  if (t.length > 40) return null;
  return HEADERS.find(([, re]) => re.test(t))?.[0] ?? null;
}

function parseHeader(lines: string[], r: StructuredResume): void {
  const rest: string[] = [];
  for (const l of lines) {
    const email = l.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
    const phone = l.match(/\+?\d[\d\s-]{8,}\d/);
    const links = l.match(/(https?:\/\/\S+|(?:www\.)?(?:linkedin|github)\.com\/\S+)/gi);
    if (email) r.contact.email ||= email[0];
    if (phone) r.contact.phone ||= phone[0].trim();
    if (links) r.contact.links = [...(r.contact.links ?? []), ...links];
    if (!email && !phone && !links) rest.push(l);
  }
  r.name = rest[0] ?? '';
  r.headline = rest[1] ?? '';
}

function parseEntryLine(line: string): ExperienceEntry {
  const range = line.match(RANGE_RE);
  const rest = (range ? line.replace(range[0], '') : line).replace(/[(),|]+\s*$/, '').trim();
  const parts = rest.split(/\s+(?:at|@)\s+|\s*[|–—]\s*|\s+-\s+|,\s+/).map((p) => p.trim()).filter(Boolean);
  return { title: parts[0] ?? '', company: parts[1] ?? '', location: parts[2] ?? '', start: range ? normDate(range[1]) : '', end: range ? normDate(range[2]) : '', bullets: [] };
}

function parseEntries<T extends { bullets: string[] }>(lines: string[], make: (l: string) => T): T[] {
  const out: T[] = [];
  for (const l of lines) {
    if (BULLET_RE.test(l) && out.length) out[out.length - 1].bullets.push(l.replace(BULLET_RE, '').trim());
    else if (BULLET_RE.test(l) || !out.length || RANGE_RE.test(l) || l.length < 90) out.push(make(l.replace(BULLET_RE, '')));
    else out[out.length - 1].bullets.push(l.trim());
  }
  return out;
}

const listItems = (lines: string[]) =>
  lines.flatMap((l) => l.replace(BULLET_RE, '').replace(/^[^:]{1,30}:\s*/, '').split(/\s*[,|;•]\s*/)).map((s) => s.trim()).filter(Boolean);

export function parseResumeText(text: string): StructuredResume {
  const r: StructuredResume = structuredClone(EMPTY_RESUME);
  const sections: Record<Section, string[]> = { header: [], summary: [], skills: [], experience: [], projects: [], education: [], certifications: [] };
  let cur: Section = 'header';
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const h = headerOf(line);
    if (h) cur = h;
    else sections[cur].push(line);
  }
  parseHeader(sections.header, r);
  r.summary = sections.summary.join(' ');
  r.skills = [...new Set(listItems(sections.skills))];
  r.experience = parseEntries(sections.experience, parseEntryLine);
  r.projects = parseEntries<ProjectEntry>(sections.projects, (l) => {
    const m = l.match(/^(.*?)\s*\((.*)\)\s*$/);
    return m ? { name: m[1], tech: m[2].split(/\s*,\s*/).filter(Boolean), bullets: [] } : { name: l, tech: [], bullets: [] };
  });
  r.education = sections.education.map((l): EducationEntry => {
    const [degree = '', institution = '', ...more] = l.replace(BULLET_RE, '').split(/\s*[,|–—]\s*/);
    const year = l.match(/\b(19|20)\d{2}\b/)?.[0] ?? '';
    return { degree, institution, year, grade: more.filter((m) => m !== year).join(', ') };
  });
  r.certifications = sections.certifications.map((l) => l.replace(BULLET_RE, '').trim());
  return r;
}

// ---------- DOCX (zip) → text, no dependencies: DecompressionStream('deflate-raw') ----------

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Extract word/document.xml from a .docx and return its paragraphs as text lines. */
export async function docxToText(buf: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a valid DOCX file');
  let p = view.getUint32(eocd + 16, true);
  const count = view.getUint16(eocd + 10, true);
  for (let n = 0; n < count; n++) {
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (name === 'word/document.xml') {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const raw = bytes.subarray(start, start + size);
      const xml = new TextDecoder().decode(method === 8 ? await inflateRaw(raw) : raw);
      return xmlToText(xml);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('DOCX has no word/document.xml');
}

export function xmlToText(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const paras = Array.from(doc.getElementsByTagNameNS('*', 'p'));
  return paras
    .map((para) => Array.from(para.getElementsByTagNameNS('*', 't')).map((t) => t.textContent ?? '').join(''))
    .join('\n')
    .trim();
}

// ---------- PDF → text (pdf.js, loaded only when the user picks a PDF) ----------

interface PdfItem { str: string; transform: number[]; hasEOL?: boolean }

/** Group pdf.js text items into lines (same baseline, left to right); pages are separated by a blank line. */
export function pdfItemsToLines(items: PdfItem[]): string[] {
  const cells = items.filter((it) => it.str.trim()).map((it) => ({ x: it.transform[4], y: it.transform[5], s: it.str }));
  cells.sort((a, b) => b.y - a.y); // PDF y grows upwards: top of page first
  const rows: { y: number; cells: typeof cells }[] = [];
  for (const c of cells) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - c.y) <= 3) row.cells.push(c); // same baseline within jitter
    else rows.push({ y: c.y, cells: [c] });
  }
  return rows
    .map((r) => r.cells.sort((a, b) => a.x - b.x).map((c) => c.s).join(' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

export async function pdfToText(buf: ArrayBuffer): Promise<string> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  } catch {
    throw new Error('Not a readable PDF (is it password-protected or corrupted?)');
  }
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(pdfItemsToLines(content.items.filter((x): x is PdfItem & typeof x => 'str' in x) as PdfItem[]).join('\n'));
  }
  const text = pages.join('\n\n').trim();
  if (!text) throw new Error('No text found in this PDF (scanned/image-only PDFs need OCR). Paste the text instead.');
  return text;
}
