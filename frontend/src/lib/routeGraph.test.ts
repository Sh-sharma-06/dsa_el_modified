import { describe, expect, it } from 'vitest';
import {
  buildServiceGraph,
  busesNeeded,
  computeBusAllocation,
  countRoutePassengers,
  dist,
  isSegmentBlocked,
  rankServiceRoutes,
  samplePoint,
  searchServiceGraph,
  selectBestRoute,
  type Closure,
  type RouteSearchResult,
  type RouteService,
} from './routeGraph';

function makeService(
  service: string,
  stops: string[],
  path: Array<[number, number]>,
): RouteService {
  const km = path.reduce((sum, p, i) => (i > 0 ? sum + dist(path[i - 1], p) : 0), 0);
  return { service, stops, path, km };
}

function makeSpeeds(entries: Array<[RouteService, number]>): Map<string, number> {
  const map = new Map<string, number>();
  for (const [route, speed] of entries) {
    map.set(samplePoint(route), speed);
  }
  return map;
}

describe('crowd planner routeGraph & A* search', () => {
  const origin: [number, number] = [12.97, 77.57];
  const dest: [number, number] = [12.99, 77.59];

  const fastDirect = makeService(
    'Direct-Fast',
    ['Majestic', 'Mid-A', 'Destination'],
    [origin, [12.98, 77.58], dest],
  );
  const longerCrowded = makeService(
    'Crowded-Branch',
    ['Majestic', 'Mid-B', 'Mid-C', 'Destination'],
    [origin, [12.972, 77.585], [12.985, 77.592], dest],
  );
  const branch3 = makeService(
    'Branch-3',
    ['Majestic', 'Mid-D', 'Destination'],
    [origin, [12.988, 77.572], dest],
  );
  const branch4 = makeService(
    'Branch-4',
    ['Majestic', 'Mid-E', 'Destination'],
    [origin, [12.968, 77.59], dest],
  );

  it('calculates bus count accurately for 40 seats', () => {
    expect(busesNeeded(95, 40)).toBe(3);
    expect(busesNeeded(80, 40)).toBe(2);
    expect(busesNeeded(81, 40)).toBe(3);
    expect(busesNeeded(40, 40)).toBe(1);
    expect(busesNeeded(1, 40)).toBe(1);
    expect(busesNeeded(0, 40)).toBe(0);
    expect(busesNeeded(95)).toBe(3);
  });

  it('computes required, budget, assigned and limiting factor', () => {
    const fleetLimited = computeBusAllocation(95, 40, 2, 1);
    expect(fleetLimited).toMatchObject({
      required: 3,
      budget: 2,
      availableReserve: 1,
      assigned: 1,
      boarded: 40,
      remaining: 55,
      limitingFactor: 'fleet',
      summaryText: '3 buses required · 2 allowed · 1 available to dispatch',
    });

    const budgetLimited = computeBusAllocation(95, 40, 2, 5);
    expect(budgetLimited).toMatchObject({
      required: 3,
      budget: 2,
      assigned: 2,
      boarded: 80,
      remaining: 15,
      limitingFactor: 'budget',
    });

    const offline = computeBusAllocation(95, 40, 2, null);
    expect(offline).toMatchObject({
      required: 3,
      budget: 2,
      availableReserve: null,
      assigned: 2,
      boarded: 80,
      remaining: 15,
      limitingFactor: 'budget',
      summaryText: '3 buses required · 2 allowed · fleet availability unknown',
    });

    const capacityOnly = computeBusAllocation(40, 40, 2, 3);
    expect(capacityOnly).toMatchObject({
      required: 1,
      assigned: 1,
      boarded: 40,
      remaining: 0,
      limitingFactor: 'capacity',
    });
  });

  describe('selectBestRoute (Task 2)', () => {
    const viaC: RouteSearchResult = {
      route: makeService('Via-C', ['A', 'C', 'B'], [[12.97, 77.59], [12.98, 77.60], [12.99, 77.61]]),
      minutesPerKm: 3,
      g: 28,
      people: 55,
    };
    const viaD: RouteSearchResult = {
      route: makeService('Via-D', ['A', 'D', 'B'], [[12.97, 77.59], [12.96, 77.60], [12.99, 77.61]]),
      minutesPerKm: 3,
      g: 20,
      people: 42,
    };
    // Include waiting people at destination B to confirm they are excluded from pickups.
    const crowdWithB = { A: 0, C: 55, D: 42, B: 999 };

    it('Budget 1 chooses faster Via-D (both serve 40, saves 8 minutes)', () => {
      const sel = selectBestRoute([viaC, viaD], {
        crowd: crowdWithB,
        capacity: 40,
        budget: 1,
        availableReserve: 3,
      });
      expect(sel.canDispatch).toBe(true);
      expect(sel.winner?.result.route.service).toBe('Via-D');
      expect(sel.winner?.served).toBe(40);
      expect(sel.ranked[1].served).toBe(40);
      expect(sel.sentence).toBe(
        'Choose Via-D. Both pick up 40 with 1 bus, and Via-D saves 8 minutes.',
      );
    });

    it('Budget 2 chooses Via-C (serves 55 vs 42, 13 more)', () => {
      const sel = selectBestRoute([viaC, viaD], {
        crowd: crowdWithB,
        capacity: 40,
        budget: 2,
        availableReserve: 3,
      });
      expect(sel.canDispatch).toBe(true);
      expect(sel.winner?.result.route.service).toBe('Via-C');
      expect(sel.winner?.served).toBe(55);
      expect(sel.ranked[1].served).toBe(42);
      expect(sel.sentence).toContain('13 more than Via-D');
    });

    it('handles an exact tie deterministically', () => {
      const r1: RouteSearchResult = { ...viaD, route: makeService('Alpha', ['A', 'X', 'B'], [[12.97, 77.59], [12.96, 77.60], [12.99, 77.61]]), g: 20 };
      const r2: RouteSearchResult = { ...viaD, route: makeService('Beta', ['A', 'Y', 'B'], [[12.97, 77.59], [12.96, 77.60], [12.99, 77.61]]), g: 20 };
      const sel = selectBestRoute([r2, r1], {
        crowd: { X: 30, Y: 30, B: 100 },
        capacity: 40,
        budget: 1,
        availableReserve: 2,
      });
      expect(sel.canDispatch).toBe(true);
      expect(sel.winner?.result.route.service).toBe('Alpha');
      expect(sel.sentence).toContain('tied with Beta');
    });

    it('refuses to dispatch when budget is 0', () => {
      const sel = selectBestRoute([viaC, viaD], {
        crowd: crowdWithB,
        capacity: 40,
        budget: 0,
        availableReserve: 3,
      });
      expect(sel.canDispatch).toBe(false);
      expect(sel.winner).toBeNull();
      expect(sel.cannotDispatchReason).toBe(
        'Nothing can be dispatched because the bus budget is 0.',
      );
    });

    it('refuses to dispatch when 0 reserve buses are available', () => {
      const sel = selectBestRoute([viaC, viaD], {
        crowd: crowdWithB,
        capacity: 40,
        budget: 2,
        availableReserve: 0,
      });
      expect(sel.canDispatch).toBe(false);
      expect(sel.winner).toBeNull();
      expect(sel.cannotDispatchReason).toBe(
        'Nothing can be dispatched because 0 reserve buses are available.',
      );
    });

    it('ranks by budget alone and marks fleet availability unknown when backend is offline', () => {
      const sel = selectBestRoute([viaC, viaD], {
        crowd: crowdWithB,
        capacity: 40,
        budget: 2,
        availableReserve: null,
      });
      expect(sel.canDispatch).toBe(true);
      expect(sel.winner?.result.route.service).toBe('Via-C');
      expect(sel.winner?.allocation.summaryText).toContain('fleet availability unknown');
      expect(sel.sentence).toContain('fleet availability unknown');
    });

    it('switches winner when long-wait priority is enabled and simulated wait exceeds 20 min', () => {
      const sel = selectBestRoute([viaC, viaD], {
        crowd: crowdWithB,
        capacity: 40,
        budget: 1,
        availableReserve: 2,
        longWaitPriority: true,
        stopWaitMin: { C: 30, D: 5 },
      });
      expect(sel.canDispatch).toBe(true);
      expect(sel.longWaitChangedAnswer).toBe(true);
      expect(sel.winner?.result.route.service).toBe('Via-C');
      expect(sel.sentence).toContain('Long-wait priority (simulated)');
      expect(sel.sentence).toContain('30 min');
    });

    it('ranks by C preview picked_up across drop-off modes (Route X vs Route Y)', () => {
      const routeX: RouteSearchResult = {
        route: makeService('Route X', ['A', 'X1', 'B'], [[12.97, 77.59], [12.975, 77.595], [12.99, 77.61]]),
        minutesPerKm: 3,
        g: 15,
        people: 80,
      };
      const routeY: RouteSearchResult = {
        route: makeService('Route Y', ['A', 'Y1', 'B'], [[12.97, 77.59], [12.98, 77.60], [12.99, 77.61]]),
        minutesPerKm: 3,
        g: 25,
        people: 80,
      };
      const sameCrowd = { A: 40, X1: 40, Y1: 40, B: 0 };

      // Everyone rides ("none"): both carry 40 -> faster Route X wins.
      const noneSel = selectBestRoute([routeX, routeY], {
        crowd: sameCrowd,
        capacity: 40,
        budget: 1,
        availableReserve: 1,
        previewByService: {
          'Route X': { served: 40, waiting: 80, required: 2, assigned: 1, remaining: 40, servedStops: ['A'] },
          'Route Y': { served: 40, waiting: 80, required: 2, assigned: 1, remaining: 40, servedStops: ['A'] },
        },
      });
      expect(noneSel.winner?.result.route.service).toBe('Route X');
      expect(noneSel.winner?.served).toBe(40);

      // 80% drop-offs ("pct80"): Route X still carries 40, slower Route Y carries 72 -> Route Y wins!
      const pct80Sel = selectBestRoute([routeX, routeY], {
        crowd: sameCrowd,
        capacity: 40,
        budget: 1,
        availableReserve: 1,
        previewByService: {
          'Route X': { served: 40, waiting: 80, required: 2, assigned: 1, remaining: 40, servedStops: ['A'] },
          'Route Y': { served: 72, waiting: 80, required: 2, assigned: 1, remaining: 8, servedStops: ['A', 'Y1'] },
        },
      });
      expect(pct80Sel.winner?.result.route.service).toBe('Route Y');
      expect(pct80Sel.winner?.served).toBe(72);
    });

    it('keeps drop-off previews distinct when two candidate routes share a service name', () => {
      const dupFast: RouteSearchResult = {
        route: makeService('210-DUP', ['A', 'X1', 'B'], [[12.97, 77.59], [12.975, 77.595], [12.99, 77.61]]),
        minutesPerKm: 3,
        g: 15,
        people: 80,
      };
      const dupDropoff: RouteSearchResult = {
        route: makeService('210-DUP', ['A', 'Y1', 'B'], [[12.97, 77.59], [12.98, 77.60], [12.99, 77.61]]),
        minutesPerKm: 3,
        g: 25,
        people: 80,
      };
      const previewByRoute = new Map([
        [dupFast.route, { served: 40, waiting: 80, required: 2, assigned: 1, remaining: 40, servedStops: ['A'] }],
        [dupDropoff.route, { served: 72, waiting: 80, required: 2, assigned: 1, remaining: 8, servedStops: ['A', 'Y1'] }],
      ]);

      const sel = selectBestRoute([dupFast, dupDropoff], {
        crowd: { A: 40, X1: 40, Y1: 40, B: 0 },
        capacity: 40,
        budget: 1,
        availableReserve: 1,
        previewByRoute,
      });

      expect(sel.winner?.result.route).toBe(dupDropoff.route);
      expect(sel.winner?.served).toBe(72);
      expect(sel.ranked[1].result.route).toBe(dupFast.route);
      expect(sel.ranked[1].served).toBe(40);
    });
  });

  it('ranks paths by waiting passengers first, then shortest estimated driving time', () => {
    const speeds = makeSpeeds([
      [fastDirect, 30],
      [longerCrowded, 30],
    ]);

    // Crowded branch carries more passengers, so it wins even though it is slower.
    const crowdFirst = rankServiceRoutes(
      [fastDirect, longerCrowded],
      { 'Mid-A': 20, 'Mid-B': 45, 'Mid-C': 15 },
      [],
      speeds,
    );
    expect(crowdFirst).toHaveLength(2);
    expect(crowdFirst[0].route.service).toBe('Crowded-Branch');
    expect(crowdFirst[0].people).toBe(60);
    expect(crowdFirst[1].route.service).toBe('Direct-Fast');
    expect(crowdFirst[1].people).toBe(20);

    const best = searchServiceGraph(
      [fastDirect, longerCrowded],
      { 'Mid-A': 20, 'Mid-B': 45, 'Mid-C': 15 },
      [],
      speeds,
    );
    expect(best?.route.service).toBe('Crowded-Branch');

    // When waiting passengers tie, shortest estimated driving time wins.
    const tieBreak = rankServiceRoutes(
      [fastDirect, longerCrowded],
      { 'Mid-A': 50, 'Mid-B': 50 },
      [],
      speeds,
    );
    expect(tieBreak[0].route.service).toBe('Direct-Fast');
    expect(tieBreak[0].g).toBeLessThan(tieBreak[1].g);
  });

  it('counts unique pickup stops only and excludes the destination stop', () => {
    expect(
      countRoutePassengers(
        ['Majestic', 'Hub', 'Hub', 'Destination'],
        { Majestic: 10, Hub: 25, Destination: 99 },
      ),
    ).toBe(35);
  });

  it('builds a shared-node directed graph from published services without inventing transfers', () => {
    const speeds = makeSpeeds([
      [fastDirect, 25],
      [longerCrowded, 25],
    ]);
    const graph = buildServiceGraph([fastDirect, longerCrowded], { 'Mid-A': 10 }, speeds);
    expect(graph.services).toHaveLength(2);
    // Origin and destination are shared between both published services.
    expect(graph.branchNodes.size).toBeGreaterThanOrEqual(2);
  });

  it('handles up to four road closures across branches', () => {
    const routes = [fastDirect, longerCrowded, branch3, branch4];
    const speeds = makeSpeeds(routes.map((r) => [r, 30]));
    const crowd = { 'Mid-A': 10, 'Mid-B': 40, 'Mid-D': 30, 'Mid-E': 20 };

    const c1: Closure = { point: [12.972, 77.585], label: 'Block B', km: 1.0 };
    const c2: Closure = { point: [12.988, 77.572], label: 'Block D', km: 1.0 };
    const c3: Closure = { point: [12.968, 77.59], label: 'Block E', km: 1.0 };
    const c4: Closure = { point: [12.98, 77.58], label: 'Block A', km: 1.0 };

    expect(searchServiceGraph(routes, crowd, [], speeds)?.route.service).toBe('Crowded-Branch');
    expect(searchServiceGraph(routes, crowd, [c1], speeds)?.route.service).toBe('Branch-3');
    expect(searchServiceGraph(routes, crowd, [c1, c2], speeds)?.route.service).toBe('Branch-4');
    expect(searchServiceGraph(routes, crowd, [c1, c2, c3], speeds)?.route.service).toBe('Direct-Fast');
    expect(searchServiceGraph(routes, crowd, [c1, c2, c3, c4], speeds)).toBeNull();
  });

  it('excludes a closed road within 25 m and keeps segments farther away open', () => {
    const speeds = makeSpeeds([[fastDirect, 30]]);
    // Directly on Mid-A (0 m away) -> excluded.
    const onRoad: Closure = { point: [12.98, 77.58], label: 'Mid-A closed', km: 1.0 };
    expect(isSegmentBlocked(origin, [12.98, 77.58], [onRoad])).toBe(true);
    expect(searchServiceGraph([fastDirect], { 'Mid-A': 25 }, [onRoad], speeds)).toBeNull();

    // ~110 m away -> still open.
    const farAway: Closure = { point: [12.981, 77.58], label: 'Side street', km: 0.2 };
    expect(isSegmentBlocked(origin, [12.98, 77.58], [farAway])).toBe(false);
    expect(searchServiceGraph([fastDirect], { 'Mid-A': 25 }, [farAway], speeds)?.route.service).toBe('Direct-Fast');

    // A road reported closed by TomTom (speed = 0) is excluded.
    const zeroSpeed = makeSpeeds([[fastDirect, 0]]);
    expect(searchServiceGraph([fastDirect], { 'Mid-A': 25 }, [], zeroSpeed)).toBeNull();
  });

  it('excludes services with missing traffic data and handles complete outage', () => {
    const emptySpeeds = new Map<string, number>();
    expect(searchServiceGraph([fastDirect, longerCrowded], { 'Mid-A': 10, 'Mid-B': 50 }, [], emptySpeeds)).toBeNull();
    expect(rankServiceRoutes([fastDirect, longerCrowded], { 'Mid-A': 10, 'Mid-B': 50 }, [], emptySpeeds)).toEqual([]);

    // Only fastDirect has confirmed moving traffic data.
    const partialSpeeds = makeSpeeds([[fastDirect, 24]]);
    const result = searchServiceGraph([fastDirect, longerCrowded], { 'Mid-A': 10, 'Mid-B': 50 }, [], partialSpeeds);
    expect(result?.route.service).toBe('Direct-Fast');
    expect(result?.people).toBe(10);
  });
});
