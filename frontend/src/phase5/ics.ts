// RFC 5545 VCALENDAR for one interview: CRLF line ends, TEXT escaping, 75-octet line folding, UTC times.
import { safeHttpUrl } from '../lib/url';
import { label, type Interview } from './types';

export function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Fold lines longer than 75 octets (UTF-8), continuation lines start with one space. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines carry a leading space
    if (size + n > limit) {
      out.push(cur);
      cur = '';
      size = 0;
    }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export const icsDate = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export interface IcsContext {
  company: string;
  title: string;
  now?: Date;
}

/** Returns null when the interview has no scheduled time. */
export function buildIcs(i: Interview, ctx: IcsContext): string | null {
  if (!i.scheduled_at || Number.isNaN(Date.parse(i.scheduled_at))) return null;
  const start = new Date(i.scheduled_at);
  const end = new Date(start.getTime() + (i.duration_min && i.duration_min > 0 ? i.duration_min : 60) * 60_000);
  const link = safeHttpUrl(i.meeting_link);
  const desc = [
    `Round: ${label(i.round)}`,
    i.mode ? `Mode: ${label(i.mode)}` : '',
    i.interviewer ? `Interviewer: ${i.interviewer}` : '',
    link ? `Link: ${link}` : '',
    i.notes ? `Notes: ${i.notes}` : '',
  ].filter(Boolean).join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Hunting//Job Hunter//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${i.id}@hunting`,
    `DTSTAMP:${icsDate((ctx.now ?? new Date()).toISOString())}`,
    `DTSTART:${icsDate(start.toISOString())}`,
    `DTEND:${icsDate(end.toISOString())}`,
    `SUMMARY:${icsEscape(`${label(i.round)} interview — ${ctx.company} (${ctx.title})`)}`,
    `DESCRIPTION:${icsEscape(desc)}`,
    ...(link ? [`URL:${link}`] : []),
    ...(i.mode === 'onsite' ? [`LOCATION:${icsEscape(ctx.company)}`] : link ? [`LOCATION:${icsEscape(link)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
