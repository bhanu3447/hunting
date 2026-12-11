// Dependency-free SVG bar charts. Single series = one hue, no legend; values in text ink; hover via per-bar <title>;
// accessible name/description via <title>/<desc>; data table behind a disclosure; light/dark via Tailwind classes.
import { useId, type ReactNode } from 'react';
import { EmptyState } from '../components/ui';
import { displayLabel } from '../lib/format';
import { SPECTRUM, spectrumAt } from '../lib/spectrum';
import { total, type Datum } from './analytics';

interface ChartProps {
  title: string;
  desc: string;
  data: Datum[];
  /** Shown when every value is 0 or there is no data. */
  empty: string;
  /** Unit word for tooltips, e.g. "jobs". */
  unit?: string;
}

const INK = 'fill-slate-600 dark:fill-[#e6e6ec]';
const VALUE_INK = 'fill-slate-900 font-semibold dark:fill-white';
const AXIS = 'stroke-slate-300 dark:stroke-white/25';
const GRID = 'stroke-slate-200 dark:stroke-white/10';
const TRACK = 'fill-slate-100 dark:fill-white/10';

/** Time series are one measure, so one hue (violet to blue, bottom to top): a rainbow here would read as severity. */
function SpectrumGradient({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="1" x2="0" y2="0">
        <stop offset="0%" stopColor={SPECTRUM[0]} stopOpacity="0.55" />
        <stop offset="100%" stopColor={SPECTRUM[2]} />
      </linearGradient>
    </defs>
  );
}

function Frame({ title, data, unit, children, empty }: Omit<ChartProps, 'desc'> & { children: ReactNode }) {
  return (
    <figure className="card min-w-0">
      <figcaption className="mb-4 text-base font-semibold tracking-tight">{title}</figcaption>
      {total(data) === 0 ? (
        <EmptyState title="No data yet">{empty}</EmptyState>
      ) : (
        <>
          {children}
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer py-2 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white">Show data table</summary>
            <div className="max-h-60 overflow-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    <th className="py-1 pr-2">Label</th>
                    <th className="py-1 text-right">{unit ?? 'Count'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((d) => (
                    <tr key={d.label} className="border-t border-slate-100 dark:border-white/10">
                      <td className="py-1 pr-2">{d.label}</td>
                      <td className="py-1 text-right tabular-nums">{d.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </figure>
  );
}

/** Vertical bars for a time series (many thin bars, first/middle/last x labels, max on the y axis). */
export function ColumnChart(props: ChartProps) {
  const { title, desc, data, unit = 'items' } = props;
  const ids = useId();
  const W = 600, H = 200, L = 28, B = 22, T = 8;
  const max = Math.max(1, ...data.map((d) => d.value));
  const slot = (W - L) / Math.max(1, data.length);
  const bw = Math.max(2, slot - 2); // 2px gap between bars
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = new Set([0, Math.floor((data.length - 1) / 2), data.length - 1]);
  return (
    <Frame {...props}>
      <svg role="img" aria-labelledby={`${ids}t ${ids}d`} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full lg:max-w-[660px]" preserveAspectRatio="xMidYMid meet">
        <title id={`${ids}t`}>{title}</title>
        <desc id={`${ids}d`}>{desc}</desc>
        <SpectrumGradient id={`${ids}g`} />
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={L} x2={W} y1={y(max * f)} y2={y(max * f)} className={GRID} strokeWidth="1" />
        ))}
        <line x1={L} x2={W} y1={H - B} y2={H - B} className={AXIS} strokeWidth="1" />
        <text x={L - 6} y={T + 4} textAnchor="end" fontSize="16" className={INK}>{max}</text>
        <text x={L - 6} y={H - B} textAnchor="end" fontSize="16" className={INK}>0</text>
        {data.map((d, i) => {
          const h = H - B - y(d.value);
          return (
            <g key={d.label + i}>
              {/* invisible, taller hit target for the native tooltip */}
              <rect x={L + i * slot} y={T} width={slot} height={H - B - T} fill="transparent">
                <title>{`${d.label}: ${d.value} ${unit}`}</title>
              </rect>
              {d.value > 0 && (
                <rect x={L + i * slot + 1} y={y(d.value)} width={bw} height={h} rx={Math.min(2, bw / 2)} fill={`url(#${ids}g)`} pointerEvents="none" />
              )}
              {ticks.has(i) && (
                <text x={L + i * slot + slot / 2} y={H - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize="16" className={INK}>
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </Frame>
  );
}

/** Horizontal bars for categories (labels left, values right of each bar). Height grows with the row count. */
export function BarChart(props: ChartProps) {
  const { title, desc, data, unit = 'items' } = props;
  const ids = useId();
  const W = 600, ROW = 34, LABEL = 190, VALUE = 48;
  const H = data.length * ROW + 4;
  const max = Math.max(1, ...data.map((d) => d.value));
  const scale = (v: number) => ((W - LABEL - VALUE) * v) / max;
  return (
    <Frame {...props}>
      <svg role="img" aria-labelledby={`${ids}t ${ids}d`} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full lg:max-w-[660px]">
        <title id={`${ids}t`}>{title}</title>
        <desc id={`${ids}d`}>{desc}</desc>
        <line x1={LABEL} x2={LABEL} y1={0} y2={H} className={AXIS} strokeWidth="1" />
        {data.map((d, i) => {
          const yy = i * ROW + 4;
          const nice = displayLabel(d.label);
          const short = nice.length > 20 ? `${nice.slice(0, 19)}…` : nice;
          return (
            <g key={d.label}>
              <title>{`${d.label}: ${d.value} ${unit}`}</title>
              <text x={LABEL - 8} y={yy + ROW / 2} textAnchor="end" dominantBaseline="middle" fontSize="17" className={INK}>{short}</text>
              <rect x={LABEL} y={yy + 4} width={W - LABEL - VALUE} height={ROW - 10} rx="4" className={TRACK} />
              {d.value > 0 && <rect x={LABEL} y={yy + 4} width={Math.max(4, scale(d.value))} height={ROW - 10} rx="4" fill={spectrumAt(i)} />}
              <text x={LABEL + scale(d.value) + 8} y={yy + ROW / 2} dominantBaseline="middle" fontSize="17" className={VALUE_INK}>{d.value}</text>
            </g>
          );
        })}
      </svg>
    </Frame>
  );
}
