import type { Estimate, Move, Outcome } from '../api/decisionTypes';
import { clockHHMM } from './format';

export const outcomeLabel = (outcome: Outcome) =>
  ({
    applied: 'Applied',
    no_change: 'No change (improvement below the hysteresis threshold)',
    skipped: 'Skipped (fewer running buses than routes)',
  })[outcome];
export const improvementLabel = (x: number) =>
  x > 0
    ? `${(100 * x).toFixed(1)}% lower expected wait (proxy)`
    : 'no improvement';
export const deltaLabel = (before: number, target: number) =>
  target > before ? `+${target - before}` : String(target - before);
export const multiplierLabel = (m: number) => `${m.toFixed(2)}x the forecast`;
export const nowcastBarRows = (stops: Estimate[], n: number) =>
  stops
    .map((s) => ({ ...s, deviation: s.multiplier - 1 }))
    .sort(
      (a, b) =>
        Math.abs(b.deviation) - Math.abs(a.deviation) || a.stop - b.stop,
    )
    .slice(0, Math.max(0, n));

export function priority(
  policy: string,
  demand: number,
  cycle: number,
  c: number,
) {
  if (policy === 'greedy_spec') return demand / (c + 1);
  if (policy === 'greedy_marginal' || policy === 'greedy_queue')
    return (demand * cycle) / (c * (c + 1));
  throw new Error('A greedy policy is required');
}
export function replayGreedy(
  policy: string,
  demand: number[],
  cycle: number[],
  buses: number,
  minPer = 1,
) {
  const counts = demand.map(() => minPer);
  const picks = [];
  for (
    let left = buses - minPer * demand.length;
    demand.length && left > 0;
    left--
  ) {
    const ranked = demand
      .map((d, route) => ({
        route,
        priority: priority(policy, d, cycle[route], counts[route]),
      }))
      .sort(
        (a, b) =>
          b.priority - a.priority ||
          counts[a.route] - counts[b.route] ||
          a.route - b.route,
      );
    const first = ranked[0];
    picks.push({
      ...first,
      step: picks.length + 1,
      countAfter: ++counts[first.route],
      runnerUp: ranked[1] ?? null,
    });
  }
  return { counts, picks };
}
export function moveSentence(m: Move, names: ReadonlyArray<string> = []) {
  const route = (id: number) =>
    id < 0 ? 'reserve' : names[id] || `R${id + 1}`;
  const to = route(m.to_route),
    time = clockHHMM(m.time_min);
  if (m.cancelled)
    return `Move of bus ${m.bus} to ${to} was cancelled at ${time}: no stop of ${to} is reachable with the current road blocks, so the bus kept its route.`;
  if (m.kind === 'anomaly')
    return `Reserve bus ${m.bus} was sent to ${to} at ${time} (demand alert).`;
  const start = `Bus ${m.bus} moved from ${route(m.from_route)} to ${to} at ${time}.`;
  if (m.entry_stop < 0) return start;
  const entry = `'${m.entry_stop_name}' (${(m.deadhead_s / 60).toFixed(1)} min away)`;
  return m.astar_nodes > 0
    ? `${start} A* found the fastest entry stop ${entry} after searching ${m.astar_nodes} nodes.`
    : `${start} The travel-time matrix selected ${entry}.`;
}
