import type { LatLngTuple } from 'leaflet';

export interface RouteService {
  service: string;
  stops: string[];
  path: LatLngTuple[];
  km: number;
}

export interface Closure {
  point: LatLngTuple;
  label: string;
  km: number;
  segmentPath?: LatLngTuple[];
}

export interface RouteSearchResult {
  route: RouteService;
  minutesPerKm: number;
  g: number;
  people: number;
}

export interface GraphEdge {
  to: string;
  a: LatLngTuple;
  b: LatLngTuple;
  distanceKm: number;
  costMin: number;
  minutesPerKm: number;
  serviceIndex: number;
}

export interface ServiceGraph {
  /** Directed adjacency list keyed by rounded coordinate node id. */
  edges: Map<string, GraphEdge[]>;
  /** Coordinate lookup for each graph node id. */
  coords: Map<string, LatLngTuple>;
  /** Source service metadata for each published branch. */
  services: RouteService[];
  /** Midpoint traffic speed in minutes/km per service (undefined when missing/closed). */
  minutesPerKm: Array<number | undefined>;
  /** Total unique waiting passengers along each service (excluding destination). */
  servicePeople: number[];
  /** Start and goal node ids for each service branch. */
  serviceStart: string[];
  serviceGoal: string[];
  /** Shared node ids reachable by more than one published service. */
  branchNodes: Set<string>;
}

const CLOSURE_RADIUS_KM = 0.025;
export const DEFAULT_BUS_CAPACITY = 40;

export type LimitingFactor = 'capacity' | 'budget' | 'fleet';

export interface BusAllocation {
  waiting: number;
  capacity: number;
  required: number;
  budget: number;
  /** Available reserve buses from backend, or null when backend is offline. */
  availableReserve: number | null;
  assigned: number;
  boarded: number;
  remaining: number;
  limitingFactor: LimitingFactor;
  summaryText: string;
}

/**
 * Computes the three separate bus numbers and the limiting factor:
 *   required = ceil(waiting / capacity)
 *   budget   = user's max buses to send
 *   assigned = min(required, budget, availableReserve) [or min(required, budget) if offline]
 */
export function computeBusAllocation(
  waiting: number,
  capacity: number,
  budget: number,
  availableReserve: number | null,
): BusAllocation {
  const safeWaiting = Math.max(0, Math.floor(waiting));
  const safeCap = Math.max(1, Math.floor(capacity || DEFAULT_BUS_CAPACITY));
  const safeBudget = Math.max(0, Math.floor(budget));
  const required = safeWaiting > 0 ? Math.ceil(safeWaiting / safeCap) : 0;
  const knownReserve =
    availableReserve === null || !Number.isFinite(availableReserve)
      ? null
      : Math.max(0, Math.floor(availableReserve));
  const assigned =
    knownReserve === null
      ? Math.min(required, safeBudget)
      : Math.min(required, safeBudget, knownReserve);
  const boarded = Math.min(safeWaiting, assigned * safeCap);
  const remaining = Math.max(0, safeWaiting - boarded);

  let limitingFactor: LimitingFactor = 'capacity';
  if (knownReserve !== null && knownReserve < required && knownReserve <= safeBudget) {
    limitingFactor = 'fleet';
  } else if (safeBudget < required) {
    limitingFactor = 'budget';
  }

  const reqLabel = `${required} ${required === 1 ? 'bus' : 'buses'} required`;
  const budLabel = `${safeBudget} allowed`;
  const fleetLabel =
    knownReserve === null
      ? 'fleet availability unknown'
      : `${knownReserve} available to dispatch`;

  return {
    waiting: safeWaiting,
    capacity: safeCap,
    required,
    budget: safeBudget,
    availableReserve: knownReserve,
    assigned,
    boarded,
    remaining,
    limitingFactor,
    summaryText: `${reqLabel} · ${budLabel} · ${fleetLabel}`,
  };
}

/** Local tangent-plane projection in kilometres for Bengaluru. */
export function xy(p: LatLngTuple): LatLngTuple {
  return [p[0] * 111.2, p[1] * 108.35];
}

/** Straight-line distance in kilometres matching the graph edge cost metric. */
export function dist(a: LatLngTuple, b: LatLngTuple): number {
  const x = xy(a);
  const y = xy(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1]);
}

/** Shortest distance in kilometres from point p to segment (a, b). */
export function roadDistance(p: LatLngTuple, a: LatLngTuple, b: LatLngTuple): number {
  const [x, y] = xy(p);
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** Midpoint sample key used for live TomTom traffic lookup on a service path. */
export function samplePoint(route: RouteService): string {
  const [lat, lon] = route.path[Math.floor(route.path.length / 2)];
  return `${lat.toFixed(6)},${lon.toFixed(6)}`;
}

/** Canonical graph node id for a published polyline coordinate. */
export function nodeKey(p: LatLngTuple): string {
  return `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
}

/** Number of buses needed to carry waiting passengers at the given seat capacity. */
export function busesNeeded(people: number, capacity: number = DEFAULT_BUS_CAPACITY): number {
  if (people <= 0 || capacity <= 0) return 0;
  return Math.ceil(people / capacity);
}

/** Unique waiting passengers along a service's pickup stops (excluding the destination). */
export function countRoutePassengers(stops: string[], crowd: Record<string, number>): number {
  return [...new Set(stops.slice(0, -1))].reduce((sum, stop) => sum + (crowd[stop] || 0), 0);
}

/** True when a closure marker lies within 25 m of road segment (a, b). */
export function isSegmentBlocked(a: LatLngTuple, b: LatLngTuple, blocks: Closure[]): boolean {
  return blocks.some((block) => roadDistance(block.point, a, b) <= CLOSURE_RADIUS_KM);
}

/**
 * Builds a directed stop/road-section graph from published service polylines only.
 * Shared coordinates become real branching/merging nodes; no roads or undocumented
 * mid-route transfers are invented.
 */
export function buildServiceGraph(
  routes: RouteService[],
  crowd: Record<string, number>,
  speeds: Map<string, number>,
): ServiceGraph {
  const edges = new Map<string, GraphEdge[]>();
  const coords = new Map<string, LatLngTuple>();
  const nodeServices = new Map<string, Set<number>>();
  const minutesPerKm: Array<number | undefined> = [];
  const servicePeople: number[] = [];
  const serviceStart: string[] = [];
  const serviceGoal: string[] = [];

  for (let serviceIndex = 0; serviceIndex < routes.length; serviceIndex++) {
    const route = routes[serviceIndex];
    const speed = route.path.length > 0 ? speeds.get(samplePoint(route)) : undefined;
    const mpk = speed && speed > 0 ? 60 / speed : undefined;
    minutesPerKm.push(mpk);
    servicePeople.push(countRoutePassengers(route.stops, crowd));

    if (route.path.length < 2) {
      serviceStart.push('');
      serviceGoal.push('');
      continue;
    }

    const startId = nodeKey(route.path[0]);
    const goalId = nodeKey(route.path[route.path.length - 1]);
    serviceStart.push(startId);
    serviceGoal.push(goalId);

    for (let i = 0; i < route.path.length; i++) {
      const point = route.path[i];
      const id = nodeKey(point);
      if (!coords.has(id)) coords.set(id, point);
      let seen = nodeServices.get(id);
      if (!seen) {
        seen = new Set<number>();
        nodeServices.set(id, seen);
      }
      seen.add(serviceIndex);

      if (i === route.path.length - 1 || mpk === undefined) continue;
      const next = route.path[i + 1];
      const nextId = nodeKey(next);
      if (!coords.has(nextId)) coords.set(nextId, next);

      const distanceKm = dist(point, next);
      let list = edges.get(id);
      if (!list) {
        list = [];
        edges.set(id, list);
      }
      list.push({
        to: nextId,
        a: point,
        b: next,
        distanceKm,
        costMin: distanceKm * mpk,
        minutesPerKm: mpk,
        serviceIndex,
      });
    }
  }

  const branchNodes = new Set<string>();
  for (const [id, set] of nodeServices) {
    if (set.size > 1) branchNodes.add(id);
  }

  return {
    edges,
    coords,
    services: routes,
    minutesPerKm,
    servicePeople,
    serviceStart,
    serviceGoal,
    branchNodes,
  };
}

interface SearchState {
  serviceIndex: number;
  nodeId: string;
  g: number;
  f: number;
  people: number;
  step: number;
}

/**
 * Lexicographic A* over the published service graph:
 *   1. Most waiting passengers covered first.
 *   2. Shortest estimated driving time second.
 *
 * Each search state stays bound to a published service branch so A* chooses
 * across all branches simultaneously without inventing undocumented transfers,
 * and skips any road section within 25 m of a closure marker.
 */
export function searchServiceGraph(
  routes: RouteService[],
  crowd: Record<string, number>,
  blocks: Closure[],
  speeds: Map<string, number>,
): RouteSearchResult | null {
  const graph = buildServiceGraph(routes, crowd, speeds);
  const open: SearchState[] = [];
  const bestG = new Map<string, number>();

  for (let s = 0; s < graph.services.length; s++) {
    const mpk = graph.minutesPerKm[s];
    const startId = graph.serviceStart[s];
    const goalId = graph.serviceGoal[s];
    if (mpk === undefined || !startId || !goalId) continue;

    const startCoord = graph.coords.get(startId)!;
    const goalCoord = graph.coords.get(goalId)!;
    const h = dist(startCoord, goalCoord) * mpk;
    const stateKey = `${s}:${startId}:0`;
    bestG.set(stateKey, 0);
    open.push({
      serviceIndex: s,
      nodeId: startId,
      g: 0,
      f: h,
      people: graph.servicePeople[s],
      step: 0,
    });
  }

  while (open.length > 0) {
    open.sort((a, b) => b.people - a.people || a.f - b.f);
    const current = open.shift()!;
    const route = graph.services[current.serviceIndex];
    const mpk = graph.minutesPerKm[current.serviceIndex]!;
    const goalId = graph.serviceGoal[current.serviceIndex];

    if (current.step === route.path.length - 1 && current.nodeId === goalId) {
      return {
        route,
        minutesPerKm: mpk,
        g: current.g,
        people: current.people,
      };
    }

    const outgoing = graph.edges.get(current.nodeId);
    if (!outgoing) continue;

    const expectedNext = route.path[current.step + 1];
    if (!expectedNext) continue;
    const expectedNextId = nodeKey(expectedNext);
    const goalCoord = graph.coords.get(goalId)!;

    for (const edge of outgoing) {
      if (edge.serviceIndex !== current.serviceIndex || edge.to !== expectedNextId) continue;
      if (isSegmentBlocked(edge.a, edge.b, blocks)) continue;

      const nextG = current.g + edge.costMin;
      const nextStep = current.step + 1;
      const stateKey = `${current.serviceIndex}:${edge.to}:${nextStep}`;
      const previousG = bestG.get(stateKey);
      if (previousG !== undefined && previousG <= nextG) continue;

      bestG.set(stateKey, nextG);
      const nextCoord = graph.coords.get(edge.to)!;
      open.push({
        serviceIndex: current.serviceIndex,
        nodeId: edge.to,
        g: nextG,
        f: nextG + dist(nextCoord, goalCoord) * mpk,
        people: current.people,
        step: nextStep,
      });
    }
  }

  return null;
}

/** Ranks all unblocked published service branches using the graph-based A* search. */
export function rankServiceRoutes(
  routes: RouteService[],
  crowd: Record<string, number>,
  blocks: Closure[],
  speeds: Map<string, number>,
): RouteSearchResult[] {
  return routes
    .flatMap((route) => {
      const candidate = searchServiceGraph([route], crowd, blocks, speeds);
      return candidate ? [candidate] : [];
    })
    .sort((a, b) => b.people - a.people || a.g - b.g);
}
