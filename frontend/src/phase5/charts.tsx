// Dependency-free SVG bar charts. Single series = one hue, no legend; values in text ink; hover via per-bar <title>;
// accessible name/description via <title>/<desc>; data table behind a disclosure; light/dark via Tailwind classes.
import { useId, type ReactNode } from 'react';
import { EmptyState } from '../components/ui';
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

const BAR = 'fill-indigo-500 dark:fill-indigo-400';
const INK = 'fill-slate-600 dark:fill-slate-300';
const AXIS = 'stroke-slate-300 dark:stroke-slate-700';

function Frame({ title, data, unit, children, empty }: Omit<ChartProps, 'desc'> & { children: ReactNode }) {
  return (
    <figure className="card min-w-0">
      <figcaption className="mb-3 font-medium">{title}</figcaption>
      {total(data) === 0 ? (
        <EmptyState title="No data yet">{empty}</EmptyState>
      ) : (
        <>
          {children}
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer py-2 text-slate-500">Show data table</summary>
            <div className="max-h-60 overflow-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="text-xs uppercase text-slate-500">
                    <th className="py-1 pr-2">Label</th>
                    <th className="py-1 text-right">{unit ?? 'Count'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((d) => (
                    <tr key={d.label} className="border-t border-slate-100 dark:border-slate-800">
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
      <svg role="img" aria-labelledby={`${ids}t ${ids}d`} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" preserveAspectRatio="xMidYMid meet">
        <title id={`${ids}t`}>{title}</title>
        <desc id={`${ids}d`}>{desc}</desc>
        <line x1={L} x2={W} y1={H - B} y2={H - B} className={AXIS} strokeWidth="1" />
        <text x={L - 4} y={T + 4} textAnchor="end" fontSize="11" className={INK}>{max}</text>
        <text x={L - 4} y={H - B} textAnchor="end" fontSize="11" className={INK}>0</text>
        {data.map((d, i) => {
          const h = H - B - y(d.value);
          return (
            <g key={d.label + i}>
              {/* invisible, taller hit target for the native tooltip */}
              <rect x={L + i * slot} y={T} width={slot} height={H - B - T} fill="transparent">
                <title>{`${d.label}: ${d.value} ${unit}`}</title>
              </rect>
              {d.value > 0 && (
                <rect x={L + i * slot + 1} y={y(d.value)} width={bw} height={h} rx={Math.min(2, bw / 2)} className={BAR} pointerEvents="none" />
              )}
              {ticks.has(i) && (
                <text x={L + i * slot + slot / 2} y={H - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize="11" className={INK}>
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
  const W = 600, ROW = 30, LABEL = 170, VALUE = 48;
  const H = data.length * ROW + 4;
  const max = Math.max(1, ...data.map((d) => d.value));
  const scale = (v: number) => ((W - LABEL - VALUE) * v) / max;
  return (
    <Frame {...props}>
      <svg role="img" aria-labelledby={`${ids}t ${ids}d`} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full">
        <title id={`${ids}t`}>{title}</title>
        <desc id={`${ids}d`}>{desc}</desc>
        <line x1={LABEL} x2={LABEL} y1={0} y2={H} className={AXIS} strokeWidth="1" />
        {data.map((d, i) => {
          const yy = i * ROW + 4;
          const short = d.label.length > 22 ? `${d.label.slice(0, 21)}…` : d.label;
          return (
            <g key={d.label}>
              <title>{`${d.label}: ${d.value} ${unit}`}</title>
              <text x={LABEL - 8} y={yy + ROW / 2} textAnchor="end" dominantBaseline="middle" fontSize="14" className={INK}>{short}</text>
              {d.value > 0 && <rect x={LABEL} y={yy + 4} width={Math.max(2, scale(d.value))} height={ROW - 10} rx="2" className={BAR} />}
              <text x={LABEL + scale(d.value) + 6} y={yy + ROW / 2} dominantBaseline="middle" fontSize="14" className={INK}>{d.value}</text>
            </g>
          );
        })}
      </svg>
    </Frame>
  );
}
