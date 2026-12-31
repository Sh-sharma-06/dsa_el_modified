import { DEFAULT_BUS_CAPACITY } from './routeGraph';

export interface RouteDemandSnapshot {
  id: number;
  name: string;
  waiting: number;
  freeSeats: number;
}

export interface MultiBusStep {
  busNumber: number;
  routeId: number;
  routeName: string;
  extraPickups: number;
  gapBefore: number;
  gapAfter: number;
}

/**
 * Assigns 1..3 spare buses greedily one at a time, subtracting each bus's
 * pickup capacity from the chosen route's remaining unmet demand before
 * choosing the next bus.
 */
export function assignSpareBuses(
  routes: readonly RouteDemandSnapshot[],
  spareCount: number,
  capacity: number = DEFAULT_BUS_CAPACITY,
): MultiBusStep[] {
  const count = Math.max(1, Math.min(3, Math.floor(spareCount)));
  const cap = Math.max(1, capacity);
  const remaining = new Map<number, number>();
  for (const r of routes) {
    remaining.set(r.id, Math.max(0, r.waiting - r.freeSeats));
  }

  const steps: MultiBusStep[] = [];
  for (let b = 1; b <= count; b++) {
    let bestRoute: RouteDemandSnapshot | null = null;
    let bestGain = 0;
    let bestGap = 0;
    for (const r of routes) {
      const gap = remaining.get(r.id) ?? 0;
      const gain = Math.min(cap, gap);
      if (gain > bestGain || (gain === bestGain && gain > 0 && gap > bestGap)) {
        bestGain = gain;
        bestGap = gap;
        bestRoute = r;
      }
    }
    if (!bestRoute || bestGain <= 0) break;
    const before = remaining.get(bestRoute.id) ?? 0;
    const after = Math.max(0, before - bestGain);
    remaining.set(bestRoute.id, after);
    steps.push({
      busNumber: b,
      routeId: bestRoute.id,
      routeName: bestRoute.name,
      extraPickups: bestGain,
      gapBefore: before,
      gapAfter: after,
    });
  }
  return steps;
}
