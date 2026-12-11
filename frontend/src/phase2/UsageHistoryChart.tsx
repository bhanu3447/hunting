import { ColumnChart } from '../phase5/charts';
import type { UsageDay } from './api';

/** 14-day AI request history (accessible SVG bars with a data table, same dark chart style as Analytics). */
export function UsageHistoryChart({ history }: { history: UsageDay[] }) {
  const data = history.map((d) => ({ label: d.day.slice(5), value: d.requests }));
  return (
    <ColumnChart
      title={`AI requests per day (last ${history.length} days)`}
      desc={`Bar chart of AI requests per day over the last ${history.length} days; total ${data.reduce((s, d) => s + d.value, 0)}.`}
      data={data}
      unit="requests"
      empty="No AI requests in the last 14 days."
    />
  );
}
