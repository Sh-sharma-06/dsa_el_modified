import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BUS_CAPACITY,
  selectBestRoute,
  type RouteSearchResult,
  type RouteService,
} from './routeGraph';

function makeService(
  service: string,
  stops: string[],
  path: Array<[number, number]>,
  km: number,
): RouteService {
  return { service, stops, path, km };
}

/**
 * Mirrors C dispatch_step_stop / api_json_dispatch_preview sequential execution
 * so the acceptance test verifies end-to-end agreement across planner selection,
 * assigned buses, per-stop boarding counts, and final totals.
 */
function simulateSequentialDispatch(
  stops: Array<{ name: string; waiting: number }>,
  assigned: number,
  capacity: number,
  dropoffMode: 'pct80' | 'fixed1' | 'fixed2',
) {
  const rem = stops.map((s, idx) => (idx < stops.length - 1 ? s.waiting : 0));
  const waitingTotal = rem.reduce((sum, w) => sum + w, 0);
  let pickedUp = 0;
  let deliveredToB = 0;
  let gotOffEarlier = 0;

  for (let b = 0; b < assigned; b++) {
    let onboard = 0;
    for (let i = 0; i < stops.length; i++) {
      const isOrigin = i === 0;
      const isDest = i === stops.length - 1;
      if (isDest) {
        deliveredToB += onboard;
        onboard = 0;
        continue;
      }
      let gotOff = 0;
      if (!isOrigin) {
        if (dropoffMode === 'fixed1') gotOff = onboard >= 1 ? 1 : 0;
        else if (dropoffMode === 'fixed2') gotOff = Math.min(onboard, 2);
        else gotOff = Math.floor(onboard * 0.8 + 0.5);
      }
      onboard -= gotOff;
      gotOffEarlier += gotOff;
      const boarded = Math.min(rem[i], Math.max(0, capacity - onboard));
      rem[i] -= boarded;
      onboard += boarded;
      pickedUp += boarded;
    }
  }

  const stillWaiting = rem.reduce((sum, w) => sum + w, 0);
  return {
    waitingTotal,
    pickedUp,
    deliveredToB,
    gotOffEarlier,
    stillWaiting,
    balancedDemand: waitingTotal === pickedUp + stillWaiting,
    balancedRiders: pickedUp === deliveredToB + gotOffEarlier,
  };
}

describe('Final acceptance test (A to B via C vs D)', () => {
  const viaC: RouteSearchResult = {
    route: makeService(
      'Via-C',
      ['A', 'C', 'B'],
      [
        [12.97, 77.59],
        [12.98, 77.60],
        [12.99, 77.61],
      ],
      9.3,
    ),
    minutesPerKm: 3,
    g: 28,
    people: 55,
  };
  const viaD: RouteSearchResult = {
    route: makeService(
      'Via-D',
      ['A', 'D', 'B'],
      [
        [12.97, 77.59],
        [12.96, 77.60],
        [12.99, 77.61],
      ],
      6.7,
    ),
    minutesPerKm: 3,
    g: 20,
    people: 42,
  };
  const crowd = { A: 0, C: 55, D: 42, B: 500 };

  it('Budget 1: faster path via D wins, both serve 40, fleet dispatch totals agree', () => {
    const sel = selectBestRoute([viaC, viaD], {
      crowd,
      capacity: DEFAULT_BUS_CAPACITY,
      budget: 1,
      availableReserve: 3,
    });
    expect(sel.canDispatch).toBe(true);
    expect(sel.winner?.result.route.service).toBe('Via-D');
    expect(sel.winner?.served).toBe(40);
    expect(sel.winner?.allocation.assigned).toBe(1);
    expect(sel.winner?.allocation.remaining).toBe(2);

    const stops = sel.winner!.result.route.stops.map((name, idx, arr) => ({
      name,
      waiting: idx < arr.length - 1 ? crowd[name as keyof typeof crowd] || 0 : 0,
    }));
    const fleet = simulateSequentialDispatch(stops, sel.winner!.allocation.assigned, DEFAULT_BUS_CAPACITY, 'pct80');
    expect(fleet.waitingTotal).toBe(42);
    expect(fleet.pickedUp).toBe(sel.winner!.served);
    expect(fleet.stillWaiting).toBe(sel.winner!.allocation.remaining);
    expect(fleet.deliveredToB).toBe(40);
    expect(fleet.gotOffEarlier).toBe(0);
    expect(fleet.balancedDemand).toBe(true);
    expect(fleet.balancedRiders).toBe(true);
  });

  it('Budget 2: path via C wins serving 55 (13 more), fleet dispatch totals agree', () => {
    const sel = selectBestRoute([viaC, viaD], {
      crowd,
      capacity: DEFAULT_BUS_CAPACITY,
      budget: 2,
      availableReserve: 3,
    });
    expect(sel.canDispatch).toBe(true);
    expect(sel.winner?.result.route.service).toBe('Via-C');
    expect(sel.winner?.served).toBe(55);
    expect(sel.ranked[1].served).toBe(42);
    expect(sel.winner!.served - sel.ranked[1].served).toBe(13);
    expect(sel.winner?.allocation.assigned).toBe(2);
    expect(sel.winner?.allocation.remaining).toBe(0);

    const stops = sel.winner!.result.route.stops.map((name, idx, arr) => ({
      name,
      waiting: idx < arr.length - 1 ? crowd[name as keyof typeof crowd] || 0 : 0,
    }));
    const fleet = simulateSequentialDispatch(stops, sel.winner!.allocation.assigned, DEFAULT_BUS_CAPACITY, 'pct80');
    expect(fleet.waitingTotal).toBe(55);
    expect(fleet.pickedUp).toBe(sel.winner!.served);
    expect(fleet.stillWaiting).toBe(0);
    expect(fleet.deliveredToB).toBe(55);
    expect(fleet.gotOffEarlier).toBe(0);
    expect(fleet.balancedDemand).toBe(true);
    expect(fleet.balancedRiders).toBe(true);
  });
});
