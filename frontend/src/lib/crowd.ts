import type { DrillResult, Metric, Pattern, PatternSeries } from '../api/crowdTypes';

export interface BandPoint {
  buses: number;
  min: number | null;
  max: number | null;
}

export interface ChartRow {
  buses: number;
  short?: number | null;
  uniform?: number | null;
  long?: number | null;
  hub?: number | null;
  range?: [number, number] | null;
}

/** Extracts the numeric duration (minutes) for the selected drill metric. */
export function metricValue(result: DrillResult, metric: Metric): number {
  return metric === 'board' ? result.board_clear_min : result.delivered_min;
}

/** Returns the smallest fleet size that clears within targetMin for the metric, or null. */
export function recommendFor(
  results: DrillResult[],
  targetMin: number,
  metric: Metric,
): number | null {
  return results
    .filter((r) => r.cleared && metricValue(r, metric) <= targetMin)
    .reduce<number | null>(
      (best, r) => (best === null ? r.buses : Math.min(best, r.buses)),
      null,
    );
}

/** Returns the cleared result with the fastest metric time (tie-break: fewer buses), or null. */
export function fastestFor(
  results: DrillResult[],
  metric: Metric,
): DrillResult | null {
  const cleared = results.filter((r) => r.cleared);
  if (cleared.length === 0) return null;
  return [...cleared].sort(
    (a, b) => metricValue(a, metric) - metricValue(b, metric) || a.buses - b.buses,
  )[0];
}

/** Builds one chart row per tested bus count with null for uncleared pattern points. */
export function chartRows(
  patterns: PatternSeries[],
  metric: Metric,
): ChartRow[] {
  const ks = [
    ...new Set(patterns.flatMap((p) => p.results.map((r) => r.buses))),
  ].sort((a, b) => a - b);
  return ks.map((buses) => {
    const row: ChartRow = { buses };
    for (const p of patterns) {
      const r = p.results.find((item) => item.buses === buses);
      row[p.pattern] = r?.cleared ? metricValue(r, metric) : null;
    }
    return row;
  });
}

/** Computes per-fleet-size min/max envelope across patterns, ignoring uncleared points. */
export function bandFor(
  patterns: PatternSeries[],
  metric: Metric = 'board',
): BandPoint[] {
  return chartRows(patterns, metric).map((row) => {
    const values = patterns
      .map((p) => row[p.pattern as Pattern])
      .filter((v): v is number => typeof v === 'number');
    return {
      buses: row.buses,
      min: values.length ? Math.min(...values) : null,
      max: values.length ? Math.max(...values) : null,
    };
  });
}

/** Formats the human-readable recommendation or infeasibility sentence for the active metric. */
export function crowdSentence(
  best: number | null,
  worst: number | null,
  targetMin: number,
  maxBuses: number,
  metric: Metric,
  fastest: DrillResult | null,
  total: number,
): string {
  const label = metric === 'board' ? 'Boarding cleared' : 'Everyone delivered';
  if (best === null && worst === null) {
    const fastestSuffix = fastest
      ? `the fastest is ${metricValue(fastest, metric).toFixed(1)} minutes with ${fastest.buses} ${fastest.buses === 1 ? 'bus' : 'buses'}.`
      : 'no tested fleet cleared the crowd.';
    return `${label}: Not possible with up to ${maxBuses} buses; ${fastestSuffix}`;
  }
  const describe = (k: number | null) =>
    k === null
      ? 'more than the tested fleet'
      : `${k} ${k === 1 ? 'bus' : 'buses'}`;
  const verb = metric === 'board' ? 'clear' : 'deliver';
  return `${label}: To ${verb} ${total} people within ${targetMin} minutes you need ${describe(best)} in the best case and ${describe(worst)} in the worst case.`;
}
