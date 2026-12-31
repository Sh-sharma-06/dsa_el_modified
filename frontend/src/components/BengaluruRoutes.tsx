import peakCrowds from '../peakCrowds.json';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMapEvents, useMap } from 'react-leaflet';
import L, { type LatLngTuple } from 'leaflet';
import { BACKEND_START_COMMAND, isBackendOfflineError, parseJsonSafe } from '../api/client';
import {
  busesNeeded,
  countRoutePassengers,
  DEFAULT_BUS_CAPACITY,
  dist,
  LONG_WAIT_THRESHOLD_MIN,
  rankServiceRoutes,
  roadDistance,
  samplePoint,
  searchServiceGraph,
  selectBestRoute,
  xy,
  type Closure,
  type PreviewAllocationOverride,
  type RouteSearchResult,
  type RouteService as Service,
} from '../lib/routeGraph';
import {
  DROPOFF_LABELS,
  type AppliedDispatchPlan,
  type DispatchPreviewResponse,
  type DropoffMode,
} from './DispatchPlanPreview';
import {
  buildDrawnMapLegend,
  CandidateRouteLegend,
  getRouteLineStyle,
  getStopDotColor,
  MAP_ROUTE_COLORS,
  type CandidateLegendEntry,
  type RouteLineRole,
} from './CandidateRouteLegend';
import { RouteLinkedListBar } from './RouteLinkedListBar';
import { HowItWorksStrip } from './HowItWorksStrip';
import '../layoutRedesign.css';

const last = <T,>(values: T[]) => values[values.length - 1];

const PLANNER_HOW_STEPS = [
  {
    tag: 'REAL' as const,
    title: 'Published BMTC routes & live speed',
    body: 'Stops and road polylines come from BMTC GTFS data; midpoint speeds are checked from TomTom.',
  },
  {
    tag: 'SIMULATED' as const,
    title: 'Waiting crowds & closures',
    body: 'Manual sliders or Wednesday simulated queues represent passengers; road closures are scenario inputs.',
  },
  {
    tag: 'LOGIC' as const,
    title: 'Lexicographic A* graph search',
    body: 'Walks published road sections, skips closed segments (25 m), serves the most people first, then shortest time.',
  },
  {
    tag: 'OUTPUT' as const,
    title: 'Recommended service & buses',
    body: 'Shows the winning path, bus trips needed (backend seat capacity), estimated time, and any waiting riders left off-route.',
  },
];

function Frame({ path }: { path: LatLngTuple[] }) {
  const map = useMap();
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);
  useEffect(() => {
    map.invalidateSize();
    if (path.length > 0) {
      map.fitBounds(path, { padding: [30, 30], maxZoom: 16 });
    }
  }, [map, path]);
  useEffect(() => {
    const container = map.getContainer();
    let rafId: number | null = null;
    const resizeAndFit = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        map.invalidateSize();
        if (pathRef.current.length > 0) {
          map.fitBounds(pathRef.current, { padding: [30, 30], maxZoom: 16 });
        }
      });
    };
    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(resizeAndFit)
      : null;
    ro?.observe(container);
    const t = window.setTimeout(resizeAndFit, 120);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.clearTimeout(t);
    };
  }, [map]);
  return null;
}

function MapClick({ onPick }: { onPick: (p: LatLngTuple) => void }) {
  useMapEvents({ click: (e) => onPick([e.latlng.lat, e.latlng.lng]) });
  return null;
}

function BusPreview({
  path,
  duration = 20000,
  onProgress,
}: {
  path: LatLngTuple[];
  duration?: number;
  onProgress?: (fraction: number) => void;
}) {
  const lengths = useMemo(() => {
    const values = [0];
    for (let i = 1; i < path.length; i++) values.push(values[i - 1] + dist(path[i - 1], path[i]));
    return values;
  }, [path]);
  const [progress, setProgress] = useState(0);
  const completed = useRef(0);
  useEffect(() => {
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const fraction = Math.min(1, completed.current + (now - previous) / Math.max(1, duration));
      previous = now;
      completed.current = fraction;
      setProgress(fraction);
      onProgress?.(fraction);
      if (fraction === 1) window.clearInterval(timer);
    }, 80);
    return () => window.clearInterval(timer);
  }, [duration, onProgress]);
  const travelled = progress * last(lengths);
  const i = lengths.findIndex((length) => length > travelled);
  let position = last(path);
  if (i > 0) {
    const a = path[i - 1],
      b = path[i],
      t = (travelled - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
    position = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  }
  return (
    <CircleMarker center={position} radius={9} pathOptions={{ color: 'white', fillColor: '#7721af', fillOpacity: 1 }}>
      <Tooltip permanent direction="top">
        {progress === 1 ? 'Bus arrived' : 'Simulated bus'}
      </Tooltip>
    </CircleMarker>
  );
}

function useTraffic(pointsKey: string) {
  const [snapshot, setSnapshot] = useState<{ key: string; speeds: Map<string, number>; error: string; time: string } | null>(null);
  useEffect(() => {
    if (!pointsKey) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      const speeds = new Map<string, number>();
      let error = '';
      await Promise.all(
        pointsKey.split('|').map(async (point) => {
          try {
            const response = await fetch('/api/traffic/flow?point=' + point, { cache: 'no-store', signal: controller.signal });
            const data = (await parseJsonSafe(response)) as { speed?: number; closed?: boolean; error?: { message?: string } | string };
            if (!response.ok) {
              const msg = typeof data.error === 'string' ? data.error : data.error?.message;
              throw Error(msg || 'Traffic lookup failed.');
            }
            if (typeof data.speed !== 'number' || !Number.isFinite(data.speed) || data.speed < 0) {
              throw Error('No usable traffic reading.');
            }
            speeds.set(point, data.closed ? 0 : data.speed);
          } catch (e) {
            error = isBackendOfflineError(e)
              ? `Backend is not running. Start it with: ${BACKEND_START_COMMAND}`
              : e instanceof Error
                ? e.message
                : 'Traffic unavailable.';
          }
        }),
      );
      if (!controller.signal.aborted) {
        setSnapshot({ key: pointsKey, speeds, error, time: new Date().toLocaleTimeString() });
        timer = window.setTimeout(refresh, 60000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [pointsKey]);
  return snapshot?.key === pointsKey ? snapshot : null;
}

export default function BengaluruRoutes({
  onApplyPlan,
  onFingerprintChange,
}: {
  onApplyPlan?: (plan: AppliedDispatchPlan) => void;
  onFingerprintChange?: (fingerprint: string) => void;
} = {}) {
  const [services, setServices] = useState<Service[]>([]);
  const [error, setError] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [manualCrowd, setCrowd] = useState<Record<string, number>>({});
  const [stop, setStop] = useState('');
  const [blocks, setBlocks] = useState<Closure[]>([]);
  const [points, setPoints] = useState<Record<string, LatLngTuple[]>>({});
  const [choosing, setChoosing] = useState(false);
  const [preview, setPreview] = useState<Service | null>(null);
  const [alternative, setAlternative] = useState<Service | null>(null);
  const [mode, setMode] = useState('manual');
  const [period, setPeriod] = useState('morning');
  const [showLabels, setShowLabels] = useState(false);
  const [showOriginalPath, setShowOriginalPath] = useState(true);
  const [busCapacity, setBusCapacity] = useState<number>(DEFAULT_BUS_CAPACITY);
  const [availableReserve, setAvailableReserve] = useState<number | null>(null);
  const [busBudget, setBusBudget] = useState<number>(1);
  const [stopWaitMin, setStopWaitMin] = useState<Record<string, number>>({});
  const [longWaitPriority, setLongWaitPriority] = useState<boolean>(false);
  const [dropoffMode, setDropoffMode] = useState<DropoffMode>('none');
  const [applyBusy, setApplyBusy] = useState<boolean>(false);
  const [backendDispatch, setBackendDispatch] = useState<{
    key: string;
    offline: boolean;
    byIndex: Map<number, DispatchPreviewResponse>;
  } | null>(null);
  const [applyError, setApplyError] = useState<string>('');
  const [activeNodeIndex, setActiveNodeIndex] = useState<number | null>(null);
  const [pathwaysOpen, setPathwaysOpen] = useState<boolean>(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/config', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg: { capacity?: number } | null) => {
        if (cfg && typeof cfg.capacity === 'number' && cfg.capacity > 0) {
          setBusCapacity(Math.floor(cfg.capacity));
        }
      })
      .catch(() => {
        // Keep canonical DEFAULT_BUS_CAPACITY when backend is offline.
      });
    fetch('/api/state', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((st: { buses?: Array<{ state: string; pending_route?: number }> } | null) => {
        if (st && Array.isArray(st.buses)) {
          const reserve = st.buses.filter(
            (b) => b.state === 'reserve' && (b.pending_route === undefined || b.pending_route < 0),
          ).length;
          setAvailableReserve(reserve);
        }
      })
      .catch(() => {
        setAvailableReserve(null);
      });
    return () => controller.abort();
  }, []);

  function reset() {
    setBlocks([]);
    setChoosing(false);
    setCrowd({});
    setStop('');
    setPreview(null);
    setAlternative(null);
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch('/bmtc-stop-points.json', { signal: controller.signal })
      .then((r) => r.json())
      .then(setPoints)
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e));
      });
    fetch('/bmtc-services.json', { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error('Could not load Bengaluru services');
        const data: Service[] = await r.json();
        if (!data.length) throw Error('No published services available');
        setServices(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e));
      });
    return () => controller.abort();
  }, []);

  const origins = [...new Set(services.map((s) => s.stops[0]))].sort();
  const from = origin || services[0]?.stops[0];
  const available = useMemo(() => services.filter((s) => s.stops[0] === from), [services, from]);
  const destinations = [...new Set(available.flatMap((s) => s.stops.slice(1)))].filter((name) => name !== from).sort();
  const to = destination || last(available[0]?.stops ?? []);
  const options = useMemo(
    () =>
      available
        .flatMap((route) => {
          if (last(route.stops) === to) return [route];
          const stopIndex = route.stops.indexOf(to, 1);
          if (stopIndex < 1) return [];
          let closest = Infinity,
            end = 0;
          for (const point of points[to] ?? [])
            for (let i = 1; i < route.path.length; i++) {
              const distance = dist(point, route.path[i]);
              if (distance < closest) {
                closest = distance;
                end = i;
              }
            }
          if (closest > 0.45) return [];
          const path = route.path.slice(0, end + 1);
          const km = path.reduce((sum, p, i) => (i ? sum + dist(path[i - 1], p) : 0), 0);
          return [{ ...route, stops: route.stops.slice(0, stopIndex + 1), path, km }];
        })
        .sort((a, b) => a.km - b.km || a.service.localeCompare(b.service)),
    [available, to, points],
  );
  const traffic = useTraffic([...new Set(options.map(samplePoint))].sort().join('|'));
  const FALLBACK_SPEED_KMH = 18;
  const fallbackPoints = new Set<string>();
  const effectiveSpeeds = new Map<string, number>();
  for (const option of options) {
    const pt = samplePoint(option);
    if (traffic?.speeds.has(pt)) {
      effectiveSpeeds.set(pt, traffic.speeds.get(pt)!);
    } else {
      effectiveSpeeds.set(pt, FALLBACK_SPEED_KMH);
      fallbackPoints.add(pt);
    }
  }
  const crowd: Record<string, number> = mode === 'manual' ? manualCrowd : peakCrowds[period as keyof typeof peakCrowds];
  const localBest = options.length ? searchServiceGraph(options, crowd, blocks, effectiveSpeeds) : null;
  const localRanked = options.length ? rankServiceRoutes(options, crowd, blocks, effectiveSpeeds) : [];

  const backendKey = JSON.stringify({
    routes: options.map((route, index) => ({
      index,
      speed_kmh: effectiveSpeeds.get(samplePoint(route)) ?? FALLBACK_SPEED_KMH,
      people: countRoutePassengers(route.stops, crowd),
    })),
    closures: blocks.map((b) => [Number(b.point[0].toFixed(6)), Number(b.point[1].toFixed(6))]),
  });
  const [backendResult, setBackendResult] = useState<{
    key: string;
    best: RouteSearchResult | null;
    ranked: RouteSearchResult[];
  } | null>(null);
  useEffect(() => {
    if (!options.length) return;
    let active = true;
    const payload = {
      routes: options.map((route, index) => ({
        index,
        speed_kmh: effectiveSpeeds.get(samplePoint(route)) ?? FALLBACK_SPEED_KMH,
        people: countRoutePassengers(route.stops, crowd),
        path: route.path,
      })),
      closures: blocks.map((b) => b.point),
    };
    fetch('/api/planner/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          best_index: number;
          ranked: Array<{ index: number; people: number; minutes: number; km: number }>;
        };
        if (!active || !Array.isArray(data.ranked)) return;
        const rankedEntries: RouteSearchResult[] = data.ranked
          .map((row) => {
            const route = options[row.index];
            if (!route) return null;
            const speed = effectiveSpeeds.get(samplePoint(route)) ?? FALLBACK_SPEED_KMH;
            return {
              route,
              minutesPerKm: speed > 0 ? 60 / speed : 0,
              g: row.minutes,
              people: row.people,
            };
          })
          .filter((item): item is RouteSearchResult => item !== null);
        const bestEntry = rankedEntries.find((e) => options.indexOf(e.route) === data.best_index) ?? rankedEntries[0] ?? null;
        setBackendResult({ key: backendKey, best: bestEntry, ranked: rankedEntries });
      })
      .catch(() => {
        /* Backend offline: keep local graph A* fallback seamlessly. */
      });
    return () => {
      active = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendKey]);

  const dispatchKey = JSON.stringify({
    options: options.map((r, idx) => ({
      idx,
      service: r.service,
      stops: r.stops.map((name, i) => [name, i < r.stops.length - 1 ? Math.max(0, Math.floor(crowd[name] || 0)) : 0]),
    })),
    budget: busBudget,
    capacity: busCapacity,
    dropoffMode,
  });

  useEffect(() => {
    if (!options.length) return;
    let active = true;
    const byIndex = new Map<number, DispatchPreviewResponse>();
    Promise.all(
      options.map(async (route, idx) => {
        const stopPayloads = route.stops.map((name, i) => ({
          name,
          waiting: i < route.stops.length - 1 ? Math.max(0, Math.floor(crowd[name] || 0)) : 0,
        }));
        const res = await fetch('/api/dispatch/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service: route.service,
            stops: stopPayloads,
            budget: busBudget,
            capacity: busCapacity,
            dropoff_mode: dropoffMode,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const preview = (await parseJsonSafe(res)) as DispatchPreviewResponse;
        byIndex.set(idx, preview);
      }),
    )
      .then(() => {
        if (!active) return;
        setBackendDispatch({ key: dispatchKey, offline: false, byIndex });
      })
      .catch(() => {
        if (!active) return;
        setBackendDispatch({ key: dispatchKey, offline: true, byIndex: new Map() });
      });
    return () => {
      active = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatchKey]);

  const currentDispatchMap = backendDispatch?.key === dispatchKey && !backendDispatch.offline ? backendDispatch.byIndex : null;
  const dispatchOffline = backendDispatch?.key === dispatchKey && backendDispatch.offline;
  const dispatchPending = options.length > 0 && !currentDispatchMap && !dispatchOffline;

  const previewByRoute = new Map<Service, PreviewAllocationOverride>();
  if (currentDispatchMap) {
    for (let idx = 0; idx < options.length; idx++) {
      const p = currentDispatchMap.get(idx);
      if (!p) continue;
      const servedStops = p.summary_stops.filter((s) => s.total_boarded > 0).map((s) => s.name);
      previewByRoute.set(options[idx], {
        served: p.totals.picked_up,
        waiting: p.totals.waiting,
        required: p.required,
        assigned: p.assigned,
        remaining: p.totals.still_waiting,
        limitingFactor: p.limiting_factor,
        servedStops,
      });
    }
  }

  const usingBackend = backendResult?.key === backendKey;
  const rawRanked = usingBackend ? backendResult.ranked : localRanked;
  const selection = selectBestRoute(rawRanked, {
    crowd,
    capacity: busCapacity,
    budget: busBudget,
    availableReserve,
    longWaitPriority,
    stopWaitMin,
    longWaitThresholdMin: LONG_WAIT_THRESHOLD_MIN,
    previewByRoute: currentDispatchMap ? previewByRoute : undefined,
  });
  const best = selection.winner?.result ?? (usingBackend ? backendResult.best : localBest);
  const ranked = selection.ranked.map((entry) => entry.result);
  const originalResult = useMemo(
    () => (options.length ? searchServiceGraph(options, crowd, [], effectiveSpeeds) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [options, crowd, backendKey],
  );
  const result = selection.canDispatch
    ? ranked.find((entry) => entry.route === alternative) ?? best ?? undefined
    : undefined;
  const selected = result?.route;

  const currentFingerprint = JSON.stringify({
    from,
    to,
    service: selected?.service ?? '',
    budget: busBudget,
    dropoffMode,
    crowd,
    blocks: blocks.map((b) => [b.label, b.point[0].toFixed(5), b.point[1].toFixed(5)]),
  });
  useEffect(() => {
    onFingerprintChange?.(currentFingerprint);
  }, [currentFingerprint, onFingerprintChange]);

  async function applyPlanToFleet() {
    if (!selected || !from || !to) return;
    setApplyBusy(true);
    setApplyError('');
    try {
      const stopPayloads = selected.stops.map((name, idx) => ({
        name,
        waiting: idx < selected.stops.length - 1 ? Math.max(0, Math.floor(crowd[name] || 0)) : 0,
      }));
      const res = await fetch('/api/dispatch/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service: selected.service,
          stops: stopPayloads,
          budget: busBudget,
          capacity: busCapacity,
          dropoff_mode: dropoffMode,
        }),
      });
      if (!res.ok) {
        const err = (await parseJsonSafe(res).catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(err?.error?.message || `Dispatch preview failed (${res.status})`);
      }
      const preview = (await parseJsonSafe(res)) as DispatchPreviewResponse;
      onApplyPlan?.({
        fingerprint: currentFingerprint,
        service: selected.service,
        from,
        to,
        stops: stopPayloads,
        path: selected.path,
        stopPositions: anchors.map((a) => a.position ?? null),
        budget: busBudget,
        capacity: busCapacity,
        dropoffMode,
        preview,
      });
    } catch (e: unknown) {
      setApplyError(
        isBackendOfflineError(e)
          ? `Backend offline. Start it with: ${BACKEND_START_COMMAND}`
          : e instanceof Error
            ? e.message
            : 'Could not compute dispatch preview.',
      );
    } finally {
      setApplyBusy(false);
    }
  }
  const usedFallbackSpeed = selected ? fallbackPoints.has(samplePoint(selected)) : false;
  const stops = [...new Set(options.flatMap((r) => r.stops.slice(0, -1)))].filter((s) => s !== to).sort();
  const missed = stops.filter((name) => (crowd[name] || 0) > 0 && !selected?.stops.includes(name));
  const originalMissed = stops.filter((name) => (crowd[name] || 0) > 0 && !originalResult?.route.stops.includes(name));
  const missedTotal = missed.reduce((sum, name) => sum + (crowd[name] || 0), 0);
  const totalCrowd = stops.reduce((sum, name) => sum + (crowd[name] || 0), 0);
  const pickup = stops.includes(stop) ? stop : from;
  const frame = options[0];
  const reference = selected ?? originalResult?.route ?? frame;
  const anchors = (() => {
    if (!reference) return [];
    let first = 0;
    return reference.stops.map((name, i) => {
      let bestDist = Infinity,
        index = first,
        position: LatLngTuple | undefined;
      for (const point of points[name] ?? []) {
        for (let k = first; k < reference.path.length; k++) {
          const d = dist(point, reference.path[k]);
          if (d < bestDist) {
            bestDist = d;
            index = k;
            position = point;
          }
        }
      }
      if (i === 0) {
        index = 0;
        position = reference.path[0];
      }
      if (i === reference.stops.length - 1) {
        index = reference.path.length - 1;
        position = last(reference.path);
      }
      if (position && (bestDist < 0.45 || i === 0 || i === reference.stops.length - 1)) first = index;
      else position = undefined;
      return { name, index, position };
    });
  })();
  const displayed = Array.from(new Set([pickup, ...stops.filter((s) => crowd[s] > 0)])).flatMap((name) => {
    const anchor = anchors.find((a) => a.name === name && a.position);
    const alternatives = options.filter((r) => r.stops.includes(name));
    const position =
      anchor?.position ??
      (points[name] ?? []).reduce<{ d: number; p?: LatLngTuple }>(
        (acc, p) => {
          let d = Infinity;
          for (const r of alternatives) for (const q of r.path) d = Math.min(d, dist(p, q));
          return d < acc.d ? { d, p } : acc;
        },
        { d: Infinity },
      ).p;
    return position ? [{ name, position }] : [];
  });
  const sections = anchors.flatMap((end, i) => {
    const start = anchors[i - 1];
    if (!reference || !start?.position || !end.position || start.index >= end.index) return [];
    let km = 0;
    for (let k = start.index + 1; k <= end.index; k++) km += dist(reference.path[k - 1], reference.path[k]);
    return [{ start: start.index, end: end.index, label: start.name + ' → ' + end.name, km }];
  });

  function blockAt(point: LatLngTuple, label: string, km: number, segmentPath?: LatLngTuple[]) {
    if (blocks.length >= 4) return;
    if (blocks.some((block) => dist(block.point, point) <= 0.025)) {
      setError('There is already a closure at this point.');
      return;
    }
    setBlocks([...blocks, { point, label, km, segmentPath }]);
    setError('');
    setChoosing(false);
  }

  const maxTime = Math.max(1, ...ranked.map((e) => e.g));
  const reasonSentence =
    selected && result
      ? result === best
        ? totalCrowd === 0
          ? 'No passengers entered yet. Add passengers on the left to prioritize crowd coverage — showing the fastest open path for now.'
          : ranked.length === 1
            ? 'Only one published direct service qualifies under the current traffic and road closures.'
            : 'Serves the most waiting passengers first, with the shortest estimated driving time among tied paths.'
        : best && result.people < best.people
          ? `This path serves ${best.people - result.people} fewer passengers than ${best.route.service}. Crowd coverage has first priority.`
          : best && result.g > best.g
            ? `Both paths serve the same crowd. This path takes an estimated ${(result.g - best.g).toFixed(1)} minutes longer.`
            : 'This path ties the recommended path on crowd coverage and estimated time.'
      : '';

  return (
    <main className="lr-page">
      <header className="lr-question-bar">
        <div>
          <h1>Which bus service should we send for this crowd?</h1>
          <p className="lr-question-help">
            Pick a trip, enter or simulate waiting passengers, optionally close roads, and see the best published BMTC path.
          </p>
        </div>
        <ol className="lr-steps" aria-label="Steps">
          <li><span className="lr-step-num">1</span>Choose the trip</li>
          <li><span className="lr-step-num">2</span>Set the crowd</li>
          <li><span className="lr-step-num">3</span>Close roads</li>
        </ol>
      </header>

      {dispatchPending && (
        <div className="lr-status-line" role="status" data-testid="dispatch-recalculating" style={{ marginBottom: '0.5rem' }}>
          Recalculating…
        </div>
      )}
      {dispatchOffline && (
        <div className="lr-note-warn" role="status" data-testid="dispatch-calc-offline" style={{ marginBottom: '0.6rem' }}>
          <strong>Backend offline:</strong> C drop-off calculation unavailable (<code>/api/dispatch/preview</code>). Start the backend to compute buses required, served, and left waiting.
        </div>
      )}
      {selected && result && (() => {
        const rankedTop = selection.ranked.find((entry) => entry.result.route === selected) ?? null;
        const cTop = currentDispatchMap?.get(options.indexOf(selected)) ?? null;
        const topServed = cTop ? cTop.totals.picked_up : null;
        const topRequired = cTop ? cTop.required : null;
        const topRemaining = cTop ? cTop.totals.still_waiting : null;
        const topAssigned = cTop ? cTop.assigned : (rankedTop?.allocation.assigned ?? 0);
        const dropSample = Math.min(result.people, busCapacity);
        const drop80 = Math.floor(dropSample * 0.8 + 0.5);
        return (
          <>
            <section className="lr-summary-strip" data-testid="top-summary-strip" aria-label="Recommendation summary">
              <div className="lr-summary-sentence">
                {dispatchPending
                  ? 'Recalculating…'
                  : selection.canDispatch
                    ? selection.sentence
                    : selection.cannotDispatchReason}
              </div>
              <div className="lr-summary-stat">
                <strong>{result.g.toFixed(1)} min</strong>
                <span>{usedFallbackSpeed ? 'Est. (assumed)' : 'Travel time'}</span>
              </div>
              <div className="lr-summary-stat">
                <strong>{topServed !== null ? topServed : '—'}</strong>
                <span>Served</span>
              </div>
              <div className="lr-summary-stat">
                <strong>{topRequired !== null ? topRequired : '—'}</strong>
                <span>Buses required</span>
              </div>
              <div className="lr-summary-stat" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                <div>
                  <strong style={{ display: 'block' }}>{topRemaining !== null ? topRemaining : '—'}</strong>
                  <span>Left waiting</span>
                </div>
                <button
                  type="button"
                  className="lr-btn"
                  aria-expanded={pathwaysOpen}
                  data-testid="route-pathways-toggle"
                  onClick={() => setPathwaysOpen((prev) => !prev)}
                >
                  Route pathways
                </button>
              </div>
            </section>
            {pathwaysOpen && (
              <aside className="lr-pathways-drawer" data-testid="route-pathways-panel" aria-label="Route pathways">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <h2 className="lr-card-title" style={{ margin: 0 }}>Route pathways</h2>
                  <button
                    type="button"
                    className="lr-btn"
                    aria-label="Close route pathways"
                    onClick={() => setPathwaysOpen(false)}
                  >
                    × Close
                  </button>
                </div>
                <div style={{ display: 'grid', gap: '0.65rem', fontSize: '0.84rem' }}>
                  <div>
                    <strong>Occupancy estimate:</strong>{' '}
                    {topServed !== null
                      ? `${topServed} boarded across ${topAssigned} assigned bus(es) (${topAssigned * busCapacity} seats)`
                      : 'Waiting for C dispatch preview'}
                  </div>
                  <div>
                    <strong>Best / worst drop-offs (first bus, {dropSample} onboard):</strong>
                    <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.1rem' }}>
                      <li>Best (80% rounded): {drop80} get off, {dropSample - drop80} remain</li>
                      <li>Worst (2 get off): {Math.min(dropSample, 2)} get off, {Math.max(0, dropSample - 2)} remain</li>
                      <li>Worst (1 gets off): {Math.min(dropSample, 1)} gets off, {Math.max(0, dropSample - 1)} remain</li>
                    </ul>
                  </div>
                  <div>
                    <strong>Stop details ({selected.stops.length} stops):</strong>
                    <ol style={{ margin: '0.25rem 0 0', paddingLeft: '1.25rem', maxHeight: '160px', overflowY: 'auto' }}>
                      {selected.stops.map((s, idx) => (
                        <li key={`${s}-${idx}`}>
                          {s}{' '}
                          {idx === selected.stops.length - 1
                            ? '(destination — not a pickup)'
                            : `· ${crowd[s] || 0} waiting`}
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div>
                    <strong>Other candidate paths ({Math.max(0, selection.ranked.length - 1)}):</strong>
                    <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.1rem' }}>
                      {selection.ranked
                        .filter((entry) => entry.result.route !== selected)
                        .slice(0, 6)
                        .map((entry, idx) => {
                          const s = getRouteLineStyle('other', idx);
                          return (
                            <li key={idx} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                              <span
                                aria-hidden="true"
                                style={{
                                  display: 'inline-block',
                                  width: '14px',
                                  borderTop: `3px dashed ${s.color}`,
                                  flexShrink: 0,
                                }}
                              />
                              <span>
                                {entry.result.route.service}: {entry.served} served · {entry.result.g.toFixed(1)} min
                              </span>
                            </li>
                          );
                        })}
                      {selection.ranked.length <= 1 && <li>No other eligible paths.</li>}
                    </ul>
                  </div>
                </div>
              </aside>
            )}
          </>
        );
      })()}
      <div className="lr-grid lr-grid--planner">
        {/* Left column: 3 numbered input cards */}
        <aside className="lr-col-inputs" aria-label="Planner inputs">
          <section className="lr-card">
            <h2 className="lr-card-title">
              <span className="lr-step-num">1</span>Choose the trip
            </h2>
            <label className="lr-field">
              Starting terminal
              <select
                value={from ?? ''}
                onChange={(e) => {
                  setOrigin(e.target.value);
                  setDestination('');
                  reset();
                }}
              >
                {origins.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="lr-field">
              Destination stop
              <select
                value={to ?? ''}
                onChange={(e) => {
                  setDestination(e.target.value);
                  reset();
                }}
              >
                {destinations.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            {error && (
              <p className="lr-error-line" role="alert">
                {error}
              </p>
            )}
            <p className="lr-status-line" role="status">
              {frame &&
                (traffic
                  ? traffic.error
                    ? 'Traffic coverage incomplete. ' + traffic.error
                    : 'TomTom traffic updated at ' + traffic.time
                  : 'Checking live TomTom traffic…')}
            </p>
          </section>

          <section className="lr-card">
            <h2 className="lr-card-title">
              <span className="lr-step-num">2</span>Set the crowd
            </h2>
            <label className="lr-field">
              Crowd source
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="manual">Manual crowd sliders</option>
                <option value="scenario">Simulated crowd</option>
              </select>
            </label>
            {mode === 'scenario' && (
              <>
                <label className="lr-field">
                  Demand period
                  <select value={period} onChange={(e) => setPeriod(e.target.value)}>
                    <option value="morning">Morning office rush</option>
                    <option value="offpeak">Off-peak</option>
                    <option value="evening">Evening office rush</option>
                  </select>
                </label>
                <p className="lr-help">
                  Simulated Wednesday queues using BMTC scheduled arrivals and synthetic training counts. Morning 7–10 am, off-peak noon–3 pm, evening 5–8 pm (IST).
                </p>
              </>
            )}
            <label className="lr-field">
              Pickup stops on nearby candidate services
              <select value={pickup ?? ''} onChange={(e) => setStop(e.target.value)}>
                {stops.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="lr-field">
              Waiting at this stop: {crowd[pickup] || 0}{mode === 'scenario' ? ' (simulated demand)' : ''}
              <input
                disabled={mode !== 'manual'}
                type="range"
                min="0"
                max="500"
                value={crowd[pickup] || 0}
                onChange={(e) => setCrowd({ ...crowd, [pickup]: +e.target.value })}
              />
            </label>
            <label className="lr-field">
              Waiting minutes at this stop (simulated): {stopWaitMin[pickup] || 0} min
              <input
                type="number"
                min="0"
                max="180"
                value={stopWaitMin[pickup] || 0}
                onChange={(e) =>
                  setStopWaitMin({
                    ...stopWaitMin,
                    [pickup]: Math.max(0, Math.min(180, Math.floor(Number(e.target.value) || 0))),
                  })
                }
              />
            </label>
            <label className="lr-field">
              Bus budget (max buses to send)
              <input
                type="number"
                min="0"
                max="50"
                value={busBudget}
                onChange={(e) => setBusBudget(Math.max(0, Math.min(50, Math.floor(Number(e.target.value) || 0))))}
              />
            </label>
            <details className="lr-details" style={{ marginTop: '0.4rem' }}>
              <summary>Long-wait priority (simulated)</summary>
              <label className="lr-toggle" style={{ marginTop: '0.35rem' }}>
                <input
                  type="checkbox"
                  checked={longWaitPriority}
                  onChange={(e) => setLongWaitPriority(e.target.checked)}
                />
                <span>
                  Prioritize stops waiting over {LONG_WAIT_THRESHOLD_MIN} min (simulated)
                </span>
              </label>
              <p className="lr-help" style={{ marginTop: '0.25rem', marginBottom: 0 }}>
                Planner has no live waiting times; uses the simulated minutes entered per stop above (default 0 min).
              </p>
            </details>
          </section>

          <section className="lr-card">
            <h2 className="lr-card-title">
              <span className="lr-step-num">3</span>Close roads
            </h2>
            <label className="lr-field">
              Block road between stops ({blocks.length}/4)
              <select
                disabled={blocks.length >= 4}
                value=""
                onChange={(e) => {
                  if (!e.target.value || !reference) return;
                  const s = sections[Number(e.target.value)],
                    k = Math.floor((s.start + s.end - 1) / 2);
                  const a = reference.path[k],
                    b = reference.path[k + 1];
                  const segPath = reference.path.slice(s.start, s.end + 1);
                  blockAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], s.label, s.km, segPath);
                }}
              >
                <option value="">Choose a section of the route</option>
                {sections.map((s, i) => (
                  <option key={i} value={i}>
                    {s.label} · {s.km.toFixed(2)} km
                  </option>
                ))}
              </select>
            </label>
            <p className="lr-help">Road cost is mapped distance. A closure excludes services passing within 25 m of its marker.</p>
            {blocks.length > 0 && (
              <ul className="lr-closures-list">
                {blocks.map((b) => (
                  <li key={b.point.join(',')}>
                    <span>
                      {b.label} · {b.km.toFixed(2)} km
                    </span>
                    <button
                      type="button"
                      className="lr-btn"
                      aria-label={'Remove closure on ' + b.label}
                      onClick={() => setBlocks(blocks.filter((other) => other !== b))}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="lr-btn-row">
              <button
                type="button"
                className="lr-btn"
                disabled={blocks.length >= 4}
                onClick={() => setChoosing(!choosing)}
              >
                {choosing ? 'Cancel road selection' : 'Select blocked road on map'}
              </button>
              {blocks.length > 0 && (
                <button
                  type="button"
                  className="lr-btn"
                  onClick={() => {
                    setBlocks([]);
                    setError('');
                    setChoosing(false);
                  }}
                >
                  Clear all closures
                </button>
              )}
            </div>
            {choosing && (
              <p className="lr-help">Click a road on the blue path. Services passing within 25 m of that point are excluded.</p>
            )}
          </section>
        </aside>

        {/* Center column: Leaflet map with label & original-path toggles and legend */}
        <section className="lr-col-map" aria-label="Route map">
          <div className="lr-map-toolbar">
            <label className="lr-toggle">
              <input
                type="checkbox"
                checked={showLabels}
                onChange={(e) => setShowLabels(e.target.checked)}
              />
              Show passenger labels
            </label>
            {blocks.length > 0 && (
              <label className="lr-toggle">
                <input
                  type="checkbox"
                  checked={showOriginalPath}
                  onChange={(e) => setShowOriginalPath(e.target.checked)}
                />
                Show original path
              </label>
            )}
            <div className="lr-map-legend" aria-label="Map legend" data-testid="map-drawn-legend">
              {(() => {
                const unblockedSet = new Set(selection.ranked.map((r) => r.result.route));
                const winnerRoute = selection.canDispatch ? (selection.winner?.result.route ?? null) : null;
                const origRoute =
                  blocks.length > 0 && showOriginalPath && originalResult && originalResult.route !== winnerRoute
                    ? originalResult.route
                    : null;
                let otherIdx = 0;
                const items: Array<{ key: string; service: string; role: RouteLineRole; color: string; dashed: boolean; weight: number }> = [];
                if (origRoute) {
                  const st = getRouteLineStyle('original');
                  items.push({ key: 'original', service: origRoute.service, role: 'original', color: st.color, dashed: Boolean(st.dashArray), weight: st.weight });
                }
                for (let idx = 0; idx < options.length; idx++) {
                  const route = options[idx];
                  if (route === origRoute) continue;
                  const isRec = route === winnerRoute;
                  const isBlocked = !unblockedSet.has(route) && blocks.length > 0;
                  const role: RouteLineRole = isRec ? 'recommended' : isBlocked ? 'blocked' : 'other';
                  const st = getRouteLineStyle(role, role === 'recommended' ? 0 : otherIdx++);
                  items.push({ key: `opt-${idx}`, service: route.service, role, color: st.color, dashed: Boolean(st.dashArray), weight: st.weight });
                }
                // Put recommended first or keep clear order, and blocked road last.
                const hasBlockedSeg = blocks.some((b) => b.segmentPath && b.segmentPath.length >= 2);
                const legendItems = buildDrawnMapLegend(items, hasBlockedSeg);
                return legendItems.map((item) => (
                  <span
                    key={item.key}
                    className="lr-legend-item"
                    data-testid={`map-legend-${item.key}`}
                    data-color={item.color}
                    data-dashed={item.dashed ? 'true' : 'false'}
                  >
                    <i
                      aria-hidden="true"
                      style={{
                        display: 'inline-block',
                        width: '18px',
                        height: 0,
                        borderTop: `${Math.min(4, Math.max(2, item.weight - 1))}px ${item.dashed ? 'dashed' : 'solid'} ${item.color}`,
                      }}
                    />
                    {item.label}
                  </span>
                ));
              })()}
            </div>
          </div>
          <div className="lr-map-frame">
            <MapContainer center={[12.97, 77.59]} zoom={12} style={{ height: '100%', width: '100%' }}>
              <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap contributors" />
              {frame && <Frame path={selected?.path ?? originalResult?.route.path ?? frame.path} />}
              <MapClick
                onPick={(p) => {
                  if (choosing && reference) {
                    let nearest = 1,
                      bestDist = Infinity;
                    for (let i = 1; i < reference.path.length; i++) {
                      const d = roadDistance(p, reference.path[i - 1], reference.path[i]);
                      if (d < bestDist) {
                        bestDist = d;
                        nearest = i;
                      }
                    }
                    if (bestDist > 0.15) {
                      setError('Click closer to the selected route, or use the road dropdown.');
                      return;
                    }
                    setError('');
                    const a = reference.path[nearest - 1],
                      b = reference.path[nearest];
                    const [x, y] = xy(p),
                      [ax, ay] = xy(a),
                      [bx, by] = xy(b);
                    const dx = bx - ax,
                      dy = by - ay,
                      t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
                    const section = sections.find((s) => s.start < nearest && nearest <= s.end);
                    const segPath = section ? reference.path.slice(section.start, section.end + 1) : [a, b];
                    blockAt(
                      [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
                      section?.label ?? 'Mapped segment on ' + reference.service,
                      section?.km ?? dist(a, b),
                      segPath,
                    );
                  }
                }}
              />
              {/* Draw order: 1. Other candidates (thinner dashed purple/teal/pink), 2. Original (dashed orange), 3. Recommended/selected (solid blue on top), 4. Blocked road (solid red above all) */}
              {(() => {
                const unblockedSet = new Set(selection.ranked.map((r) => r.result.route));
                const winnerRoute = selection.canDispatch ? (selection.winner?.result.route ?? null) : null;
                const origRoute =
                  blocks.length > 0 && showOriginalPath && originalResult && originalResult.route !== winnerRoute
                    ? originalResult.route
                    : null;
                let otherIdx = 0;
                const drawItems = options.map((route, idx) => {
                  const isRecommended = route === winnerRoute;
                  const isOriginal = route === origRoute;
                  const isBlocked = !unblockedSet.has(route) && blocks.length > 0;
                  const role: RouteLineRole = isRecommended
                    ? 'recommended'
                    : isOriginal
                      ? 'original'
                      : isBlocked
                        ? 'blocked'
                        : 'other';
                  const style = getRouteLineStyle(
                    role,
                    role === 'recommended' || role === 'original' ? 0 : otherIdx++,
                  );
                  return { idx, route, role, style };
                });

                const others = drawItems.filter((item) => item.role === 'other' || item.role === 'blocked');
                const originals = drawItems.filter((item) => item.role === 'original');
                const recommendeds = drawItems.filter((item) => item.role === 'recommended');
                const ordered = [...others, ...originals, ...recommendeds];

                const recommendedStops = new Set<string>(winnerRoute?.stops ?? []);
                const routeColorsByStop = new Map<string, string[]>();
                for (const item of ordered) {
                  for (const stopName of item.route.stops) {
                    const list = routeColorsByStop.get(stopName);
                    if (list) list.push(item.style.color);
                    else routeColorsByStop.set(stopName, [item.style.color]);
                  }
                }

                return (
                  <>
                    {ordered.map((item) => (
                      <Polyline
                        key={`cand-${item.idx}-${item.role}`}
                        positions={item.route.path}
                        pathOptions={{
                          color: item.style.color,
                          weight: item.style.weight,
                          dashArray: item.style.dashArray,
                          opacity: item.style.opacity,
                        }}
                        eventHandlers={{
                          click: () => {
                            if (item.role !== 'blocked') {
                              setAlternative(item.route === winnerRoute ? null : item.route);
                              setPreview(null);
                            }
                          },
                        }}
                      >
                        <Tooltip sticky>
                          <strong>{item.route.service}</strong> ({item.style.roleLabel})
                        </Tooltip>
                      </Polyline>
                    ))}
                    {blocks.map((b) =>
                      b.segmentPath && b.segmentPath.length >= 2 ? (
                        <Polyline
                          key={'seg-' + b.point.join(',')}
                          positions={b.segmentPath}
                          pathOptions={{ color: MAP_ROUTE_COLORS.blockedRoad, weight: 8, opacity: 1 }}
                        />
                      ) : null,
                    )}
                    {displayed.map((s) => {
                      const dotColor = getStopDotColor(s.name, recommendedStops, routeColorsByStop);
                      return (
                        <CircleMarker
                          key={s.name}
                          center={s.position}
                          radius={5}
                          pathOptions={{ color: '#ffffff', weight: 1.5, fillColor: dotColor, fillOpacity: 1 }}
                        >
                          <Tooltip key={showLabels ? 'perm' : 'hover'} permanent={showLabels} direction="bottom">
                            <strong>{s.name}</strong>
                            <br />
                            {crowd[s.name] || 0} waiting{mode === 'scenario' ? ' (scenario)' : ''}
                          </Tooltip>
                        </CircleMarker>
                      );
                    })}
                  </>
                );
              })()}
              {blocks.map((b) => (
                <CircleMarker key={b.point.join(',')} center={b.point} radius={7} pathOptions={{ color: MAP_ROUTE_COLORS.blockedRoad, fillColor: MAP_ROUTE_COLORS.blockedRoad, fillOpacity: 1 }}>
                  <Tooltip permanent direction="top">
                    <strong>Road blocked</strong>: {b.label} · {b.km.toFixed(2)} km
                  </Tooltip>
                </CircleMarker>
              ))}
              {frame && (
                <>
                  <CircleMarker center={(selected ?? originalResult?.route ?? frame).path[0]} radius={7} pathOptions={{ color: '#075c39', fillOpacity: 1 }}>
                    <Tooltip permanent>Start</Tooltip>
                  </CircleMarker>
                  <CircleMarker center={last((selected ?? originalResult?.route ?? frame).path)} radius={7} pathOptions={{ color: '#94391c', fillOpacity: 1 }}>
                    <Tooltip permanent>Destination</Tooltip>
                  </CircleMarker>
                </>
              )}
              {selected && (() => {
                const winnerRoute = selection.canDispatch ? (selection.winner?.result.route ?? null) : null;
                const origRoute =
                  blocks.length > 0 && showOriginalPath && originalResult && originalResult.route !== winnerRoute
                    ? originalResult.route
                    : null;
                const routeColor =
                  selected === winnerRoute
                    ? MAP_ROUTE_COLORS.recommended
                    : selected === origRoute
                      ? MAP_ROUTE_COLORS.original
                      : getRouteLineStyle('other', Math.max(0, options.indexOf(selected))).color;
                const pathPts = selected.path;
                const stride = Math.max(1, Math.floor(pathPts.length / 8));
                const arrowIndices: number[] = [];
                for (let k = stride; k < pathPts.length; k += stride) {
                  arrowIndices.push(k);
                }
                const activeAnchor =
                  activeNodeIndex !== null ? anchors[activeNodeIndex] : null;
                const nextAnchor =
                  activeNodeIndex !== null && activeNodeIndex + 1 < anchors.length
                    ? anchors[activeNodeIndex + 1]
                    : null;
                const activeArrow =
                  activeAnchor && nextAnchor && activeAnchor.index < nextAnchor.index
                    ? pathPts.slice(activeAnchor.index, nextAnchor.index + 1)
                    : null;
                return (
                  <>
                    {arrowIndices.map((k) => {
                      const prevPt = pathPts[k - 1];
                      const curPt = pathPts[k];
                      const angle =
                        (Math.atan2(curPt[1] - prevPt[1], curPt[0] - prevPt[0]) * 180) /
                          Math.PI -
                        90;
                      const icon = L.divIcon({
                        className: 'll-dir-arrow',
                        html: `<span style="display:inline-block;transform:rotate(${angle.toFixed(0)}deg);color:${routeColor};font-size:14px;font-weight:700;text-shadow:0 0 2px #fff;">▲</span>`,
                        iconSize: [14, 14],
                        iconAnchor: [7, 7],
                      });
                      return <Marker key={`arr-${k}`} position={curPt} icon={icon} interactive={false} />;
                    })}
                    {activeArrow && activeArrow.length >= 2 && (
                      <Polyline
                        positions={activeArrow}
                        pathOptions={{ color: '#0f766e', weight: 9, opacity: 0.85 }}
                      />
                    )}
                    {activeAnchor?.position && (
                      <CircleMarker
                        center={activeAnchor.position}
                        radius={10}
                        pathOptions={{ color: '#ffffff', fillColor: routeColor, weight: 3, fillOpacity: 1 }}
                      >
                        <Tooltip permanent direction="top">
                          Current: {activeAnchor.name}
                        </Tooltip>
                      </CircleMarker>
                    )}
                    {nextAnchor?.position && (
                      <CircleMarker
                        center={nextAnchor.position}
                        radius={9}
                        pathOptions={{ color: '#ffffff', fillColor: '#0f766e', weight: 3, fillOpacity: 1 }}
                      >
                        <Tooltip permanent direction="top">
                          Next: {nextAnchor.name}
                        </Tooltip>
                      </CircleMarker>
                    )}
                  </>
                );
              })()}
              {selected && preview === selected && (
                <BusPreview
                  key={options.indexOf(selected)}
                  path={selected.path}
                  duration={result!.g * 1000}
                  onProgress={(fraction) => {
                    const maxIdx = Math.max(0, selected.stops.length - 1);
                    setActiveNodeIndex(Math.min(maxIdx, Math.floor(fraction * maxIdx + (fraction >= 1 ? 0 : 0.001))));
                  }}
                />
              )}
            </MapContainer>
          </div>
          {selected && (() => {
            const winnerRoute = selection.canDispatch ? (selection.winner?.result.route ?? null) : null;
            const origRoute =
              blocks.length > 0 && showOriginalPath && originalResult && originalResult.route !== winnerRoute
                ? originalResult.route
                : null;
            const selColor =
              selected === winnerRoute
                ? MAP_ROUTE_COLORS.recommended
                : selected === origRoute
                  ? MAP_ROUTE_COLORS.original
                  : getRouteLineStyle('other', Math.max(0, options.indexOf(selected))).color;
            return (
              <RouteLinkedListBar
                stops={selected.stops}
                activeNodeIndex={activeNodeIndex}
                onSelectNode={setActiveNodeIndex}
                color={selColor}
              />
            );
          })()}
          {options.length > 0 && (() => {
            const unblockedMap = new Map(selection.ranked.map((r) => [r.result.route, r]));
            const winnerRoute = selection.canDispatch ? (selection.winner?.result.route ?? null) : null;
            const origRoute =
              blocks.length > 0 && showOriginalPath && originalResult && originalResult.route !== winnerRoute
                ? originalResult.route
                : null;
            let otherIdx = 0;
            const legendEntries: CandidateLegendEntry[] = [
              ...selection.ranked.map((entry) => {
                const idx = options.indexOf(entry.result.route);
                const isRec = entry.result.route === winnerRoute;
                const isOrig = entry.result.route === origRoute;
                const role: RouteLineRole = isRec ? 'recommended' : isOrig ? 'original' : 'other';
                const st = getRouteLineStyle(role, isRec || isOrig ? 0 : otherIdx++);
                return {
                  key: String(idx),
                  route: entry.result.route,
                  color: st.color,
                  dashed: Boolean(st.dashArray),
                  estimatedMin: entry.result.g,
                  km: entry.result.route.km,
                  served: entry.served,
                  waiting: entry.allocation.waiting,
                  busesToClear: entry.allocation.required,
                  recommended: isRec,
                  blocked: false,
                  assumedSpeed: fallbackPoints.has(samplePoint(entry.result.route)),
                };
              }),
              ...options
                .filter((route) => !unblockedMap.has(route) && blocks.length > 0)
                .map((route) => {
                  const idx = options.indexOf(route);
                  const isOrig = route === origRoute;
                  const role: RouteLineRole = isOrig ? 'original' : 'blocked';
                  const st = getRouteLineStyle(role, isOrig ? 0 : otherIdx++);
                  const waiting = countRoutePassengers(route.stops, crowd);
                  return {
                    key: String(idx),
                    route,
                    color: st.color,
                    dashed: Boolean(st.dashArray),
                    estimatedMin: null,
                    km: route.km,
                    served: 0,
                    waiting,
                    busesToClear: busesNeeded(waiting, busCapacity),
                    recommended: false,
                    blocked: true,
                    assumedSpeed: fallbackPoints.has(samplePoint(route)),
                  };
                }),
            ];
            const selectedKey = selected ? String(options.indexOf(selected)) : null;
              return (
                <CandidateRouteLegend
                  entries={legendEntries.map((entry) => {
                    const idx = Number(entry.key);
                    const cPreview = currentDispatchMap?.get(idx);
                    if (!cPreview || entry.blocked) return entry;
                    return {
                      ...entry,
                      served: cPreview.totals.picked_up,
                      waiting: cPreview.totals.waiting,
                      busesToClear: cPreview.required,
                    };
                  })}
                  selectedKey={selectedKey}
                  dropoffLabel={DROPOFF_LABELS[dropoffMode]}
                  onSelect={(entry) => {
                    if (entry.blocked) return;
                    setAlternative(entry.route === winnerRoute ? null : entry.route);
                    setPreview(null);
                  }}
                />
              );
          })()}
        </section>

        {/* Right column: Answer hero + 4 tiles + comparison bars + yellow note */}
        <aside className="lr-col-answer" aria-label="Recommended service" aria-live="polite">
          {!selection.canDispatch ? (
            <section className="lr-hero lr-hero--warn" data-testid="cannot-dispatch-card">
              <div className="lr-hero-eyebrow">Cannot dispatch</div>
              <h2>No buses assigned</h2>
              <p>{selection.cannotDispatchReason}</p>
            </section>
          ) : selected && result ? (() => {
            const rankedEntry = selection.ranked.find((entry) => entry.result.route === selected) ?? null;
            const cPreview = currentDispatchMap?.get(options.indexOf(selected)) ?? null;
            const allocation = rankedEntry?.allocation ?? null;
            const recBoarded = cPreview ? cPreview.totals.picked_up : allocation?.boarded ?? null;
            const recRequired = cPreview ? cPreview.required : allocation?.required ?? null;
            const recRemaining = cPreview ? cPreview.totals.still_waiting : allocation?.remaining ?? null;
            const recAssigned = cPreview ? cPreview.assigned : allocation?.assigned ?? null;
            const recWaiting = cPreview ? cPreview.totals.waiting : allocation?.waiting ?? result.people;
            const recLimiting = cPreview ? cPreview.limiting_factor : allocation?.limitingFactor ?? 'capacity';
            const recSummaryText =
              cPreview !== null
                ? `${cPreview.required} ${cPreview.required === 1 ? 'bus' : 'buses'} required · ${busBudget} allowed · ${cPreview.available_reserve} available to dispatch`
                : allocation?.summaryText ?? '';
            return (
            <>
              <section className="lr-hero lr-hero--blue" data-testid="recommended-service-panel">
                <div className="lr-hero-eyebrow">
                  {result === best
                    ? totalCrowd === 0
                      ? 'Fastest path'
                      : 'Recommended service'
                    : 'Selected alternative'}
                </div>
                <h2>{selected.service}</h2>
                <p>
                  {dispatchPending
                    ? 'Recalculating…'
                    : cPreview
                      ? `${recWaiting} passengers · ${recSummaryText}${
                          recWaiting > 0
                            ? ` (${recWaiting} waiting: ${recBoarded} board, ${recRemaining} remain)`
                            : ''
                        }. Limiting factor: ${recLimiting}. ${result === best ? selection.sentence : reasonSentence}`
                      : dispatchOffline
                        ? 'Backend offline — C drop-off calculation unavailable.'
                        : `${recWaiting} passengers · ${recSummaryText}. ${result === best ? selection.sentence : reasonSentence}`}
                </p>
              </section>

              <section className="lr-card">
                <div className="lr-tiles">
                  <div className="lr-tile" data-testid="tile-boarded">
                    <div className="lr-tile-value">{cPreview ? recBoarded : '—'}</div>
                    <div className="lr-tile-label">{mode === 'scenario' ? 'Boarded (simulated demand)' : 'Boarded'}</div>
                  </div>
                  <div className="lr-tile" data-testid="tile-required">
                    <div className="lr-tile-value">{cPreview ? recRequired : '—'}</div>
                    <div className="lr-tile-label">Buses required ({busCapacity} seats)</div>
                  </div>
                  <div className="lr-tile">
                    <div className="lr-tile-value">{result.g.toFixed(1)}</div>
                    <div className="lr-tile-label">{usedFallbackSpeed ? 'Minutes (estimated, no live traffic)' : 'Estimated minutes'}</div>
                  </div>
                  <div className="lr-tile">
                    <div className="lr-tile-value">{selected.km.toFixed(2)}</div>
                    <div className="lr-tile-label">Distance (km)</div>
                  </div>
                </div>
                <p className="lr-help" style={{ marginTop: '0.55rem', marginBottom: 0 }}>
                  {usedFallbackSpeed
                    ? `Assumed ${FALLBACK_SPEED_KMH} km/h (estimated, no live traffic). Each bus starts empty with ${busCapacity} seats heading to ${to}.`
                    : `Estimated from TomTom midpoint speed of ${effectiveSpeeds.get(samplePoint(selected))} km/h. Each bus starts empty with ${busCapacity} seats heading to ${to}.`}
                </p>
                <p className="lr-help" data-testid="bus-allocation-summary" style={{ marginTop: '0.35rem', marginBottom: 0 }}>
                  {cPreview ? (
                    <>
                      <strong>{recAssigned} assigned</strong> ({recSummaryText}) · Limiting factor: <strong>{recLimiting}</strong>
                    </>
                  ) : dispatchPending ? (
                    'Recalculating…'
                  ) : (
                    'Backend offline — C drop-off calculation unavailable.'
                  )}
                </p>
              </section>

              {blocks.length > 0 && originalResult && (
                <section className="lr-card" data-testid="closure-comparison">
                  <h2 className="lr-card-title">Before vs after closure</h2>
                  <p className="lr-help" style={{ marginTop: 0 }}>
                    {selected.service !== originalResult.route.service
                      ? `Road ${blocks[0].label} is blocked, so service ${selected.service} replaces service ${originalResult.route.service}.`
                      : `Road ${blocks[0].label} is blocked, and ${selected.service} already avoids it.`}
                  </p>
                  <div className="lr-table-wrap">
                    <table className="lr-table">
                      <thead>
                        <tr>
                          <th>Metric</th>
                          <th>Original</th>
                          <th>New</th>
                          <th>Diff</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <th scope="row">Service</th>
                          <td>{originalResult.route.service}</td>
                          <td>{selected.service}</td>
                          <td>{selected.service === originalResult.route.service ? 'same' : 'changed'}</td>
                        </tr>
                        <tr>
                          <th scope="row">People</th>
                          <td>{originalResult.people}</td>
                          <td>{result.people}</td>
                          <td>{(result.people - originalResult.people > 0 ? '+' : '') + (result.people - originalResult.people)}</td>
                        </tr>
                        <tr>
                          <th scope="row">Stops missed</th>
                          <td>{originalMissed.length}</td>
                          <td>{missed.length}</td>
                          <td>{(missed.length - originalMissed.length > 0 ? '+' : '') + (missed.length - originalMissed.length)}</td>
                        </tr>
                        <tr>
                          <th scope="row">Distance (km)</th>
                          <td>{originalResult.route.km.toFixed(2)}</td>
                          <td>{selected.km.toFixed(2)}</td>
                          <td>{((selected.km - originalResult.route.km) > 0 ? '+' : '') + (selected.km - originalResult.route.km).toFixed(2)}</td>
                        </tr>
                        <tr>
                          <th scope="row">Est. minutes</th>
                          <td>{originalResult.g.toFixed(1)}</td>
                          <td>{result.g.toFixed(1)}</td>
                          <td>{((result.g - originalResult.g) > 0 ? '+' : '') + (result.g - originalResult.g).toFixed(1)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {ranked.length > 0 && (
                <section className="lr-card">
                  <h2 className="lr-card-title">Why this one?</h2>
                  <div className="lr-bars">
                    {(() => {
                      const winnerRoute = selection.canDispatch ? (selection.winner?.result.route ?? null) : null;
                      const origRoute =
                        blocks.length > 0 && showOriginalPath && originalResult && originalResult.route !== winnerRoute
                          ? originalResult.route
                          : null;
                      let otherIdx = 0;
                      return selection.ranked.slice(0, 6).map((rankedEntry) => {
                        const entry = rankedEntry.result;
                        const isBest = entry.route === winnerRoute;
                        const isOrig = entry.route === origRoute;
                        const barStyle = getRouteLineStyle(
                          isBest ? 'recommended' : isOrig ? 'original' : 'other',
                          isBest || isOrig ? 0 : otherIdx++,
                        );
                        const barServed = rankedEntry.served;
                        const maxBarServed = Math.max(1, ...selection.ranked.slice(0, 6).map((r) => r.served));
                        const widthPct =
                          totalCrowd > 0
                            ? Math.max(6, Math.round((barServed / maxBarServed) * 100))
                            : Math.max(6, Math.round((entry.g / maxTime) * 100));
                        return (
                          <div key={options.indexOf(entry.route)} className="lr-bar-row">
                            <div className="lr-bar-head">
                              <strong>{entry.route.service}</strong>
                              <span>
                                {barServed} served · {entry.g.toFixed(1)} min
                              </span>
                            </div>
                            <div className="lr-bar-track">
                              <div
                                className={`lr-bar-fill ${isBest ? 'lr-bar-fill--best' : ''}`}
                                style={{ width: `${widthPct}%`, backgroundColor: barStyle.color }}
                              />
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                  {ranked.length === 1 && (
                    <p className="lr-help" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
                      Only one published direct path qualifies for these terminals under the current closure and traffic conditions.
                    </p>
                  )}
                </section>
              )}

              {missed.length > 0 ? (
                <div className="lr-note-warn" role="status">
                  <strong>{missedTotal} waiting passenger(s) not on this path:</strong>{' '}
                  {missed.map((s) => `${s} (${crowd[s]})`).join(', ')}. Serving these stops needs another service or a detour.
                </div>
              ) : (
                <div className="lr-status-line" role="status">
                  {options.length} direct service path(s) considered. This path covers all entered waiting passengers.
                </div>
              )}

              <section className="lr-card">
                <label className="lr-field">
                  Compare or choose a path
                  <select
                    value={result === best ? '' : options.indexOf(selected)}
                    onChange={(e) => {
                      setAlternative(e.target.value === '' ? null : options[Number(e.target.value)]);
                      setPreview(null);
                    }}
                  >
                    <option value="">Recommended · {best?.route.service}</option>
                    {ranked.slice(1).map((entry) => (
                      <option key={options.indexOf(entry.route)} value={options.indexOf(entry.route)}>
                        {entry.route.service} · {entry.people} people · {entry.g.toFixed(1)} min
                      </option>
                    ))}
                  </select>
                </label>
                <div className="lr-btn-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                  <label className="lr-field" style={{ margin: 0, flex: '1 1 180px' }}>
                    Drop-off assumption
                    <select
                      value={dropoffMode}
                      onChange={(e) => setDropoffMode(e.target.value as DropoffMode)}
                    >
                      {(Object.keys(DROPOFF_LABELS) as DropoffMode[]).map((key) => (
                        <option key={key} value={key}>
                          {DROPOFF_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="lr-btn lr-btn--primary"
                    disabled={applyBusy || !selection.canDispatch}
                    onClick={() => void applyPlanToFleet()}
                  >
                    {applyBusy ? 'Applying…' : 'Apply this plan to fleet'}
                  </button>
                  <button
                    type="button"
                    className="lr-btn"
                    onClick={() => setPreview(preview === selected ? null : selected)}
                  >
                    {preview === selected ? 'End bus preview' : 'Simulate bus movement'}
                  </button>
                </div>
                {applyError && (
                  <p className="lr-error-line" role="alert" style={{ marginTop: '0.4rem' }}>
                    {applyError}
                  </p>
                )}
                <details
                  className="lr-details"
                  style={{
                    borderLeft: `4px solid ${
                      selected === (selection.canDispatch ? selection.winner?.result.route : null)
                        ? MAP_ROUTE_COLORS.recommended
                        : getRouteLineStyle('other', Math.max(0, options.indexOf(selected))).color
                    }`,
                    paddingLeft: '0.5rem',
                  }}
                >
                  <summary>
                    Stops along selected path ({selected.stops.length})
                  </summary>
                  <ol>
                    {selected.stops.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                </details>
                <p className="lr-footnote">
                  <a href="https://github.com/Vonter/bmtc-gtfs">BMTC service data</a>
                  {mode === 'scenario' ? ' · Crowds and closures are scenario inputs.' : ''}
                </p>
              </section>
            </>
            );
          })() : (
            <section className="lr-hero lr-hero--neutral" role="status">
              <div className="lr-hero-eyebrow">{!traffic ? 'Checking traffic' : 'No eligible service'}</div>
              <h2>
                {!traffic
                  ? 'Waiting for TomTom reading…'
                  : blocks.length > 0
                    ? 'No other direct service avoids this road'
                    : 'No direct service available'}
              </h2>
              <p>
                {!traffic
                  ? 'Fetching midpoint traffic speeds for the published direct services between these terminals.'
                  : blocks.length > 0
                    ? 'All published direct services pass through the blocked road section. The original path (dashed orange) and blocked road (red) remain visible on the map.'
                    : 'No direct service has confirmed moving traffic and a path clear of the selected closures.'}
              </p>
              {blocks.length > 0 && (
                <div className="lr-btn-row" style={{ marginTop: '0.6rem' }}>
                  <button
                    type="button"
                    className="lr-btn lr-btn--primary"
                    onClick={() => {
                      setBlocks([]);
                      setError('');
                      setChoosing(false);
                    }}
                  >
                    Remove closure
                  </button>
                </div>
              )}
            </section>
          )}
        </aside>

        <div className="lr-how-area">
          <HowItWorksStrip steps={PLANNER_HOW_STEPS} />
        </div>
      </div>
    </main>
  );
}
