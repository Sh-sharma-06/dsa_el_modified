import type { BusState, RouteSummary } from '../api/types';

export interface BunchingAlertItem {
  routeId: number;
  routeName: string;
  leadBusId: number;
  trailBusId: number;
  stopGap: number;
  headwayMin: number;
  targetHeadwayMin: number;
  suggestedHoldMin: number;
}

const DEFAULT_HEADWAY_THRESHOLD_MIN = 2.5;

/**
 * Detects running buses on the same route that have bunched closer than
 * thresholdMin estimated headway (or within 1 stop), and computes a preview
 * hold duration for the trailing bus to restore even spacing.
 */
export function detectBunching(
  buses: readonly BusState[],
  routes: readonly RouteSummary[],
  thresholdMin: number = DEFAULT_HEADWAY_THRESHOLD_MIN,
): BunchingAlertItem[] {
  const alerts: BunchingAlertItem[] = [];

  for (const route of routes) {
    const nStops = route.stops.length;
    if (nStops < 2) continue;

    const running = buses
      .filter((b) => b.state === 'running' && b.route === route.id)
      .map((bus) => {
        const currentStop = bus.motion?.moving ? bus.motion.to_stop : bus.stop_idx;
        const pos = route.stops.indexOf(currentStop);
        return { bus, pos };
      })
      .filter((entry) => entry.pos >= 0)
      .sort((a, b) => a.pos - b.pos || a.bus.id - b.bus.id);

    if (running.length < 2) continue;

    const cycleMin = route.cycle_min > 0 ? route.cycle_min : route.loop_min > 0 ? route.loop_min : nStops * 3;
    const minPerStop = cycleMin / nStops;
    const targetHeadwayMin = cycleMin / running.length;

    for (let i = 0; i < running.length; i++) {
      const trail = running[i];
      const lead = running[(i + 1) % running.length];
      const rawGap = (lead.pos - trail.pos + nStops) % nStops;
      const headwayMin = rawGap * minPerStop;

      if (rawGap <= 1 || headwayMin <= thresholdMin) {
        const suggestedHoldMin = Math.max(
          0.5,
          Math.round(Math.max(0, targetHeadwayMin - headwayMin) * 10) / 10,
        );
        alerts.push({
          routeId: route.id,
          routeName: route.name,
          leadBusId: lead.bus.id,
          trailBusId: trail.bus.id,
          stopGap: rawGap,
          headwayMin: Math.round(headwayMin * 10) / 10,
          targetHeadwayMin: Math.round(targetHeadwayMin * 10) / 10,
          suggestedHoldMin,
        });
      }
    }
  }

  return alerts;
}
