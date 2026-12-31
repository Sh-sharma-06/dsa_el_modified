import { useEffect, useRef, useState } from 'react';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import type { LatLngTuple } from 'leaflet';

export type DropoffMode = 'none' | 'pct80' | 'fixed1' | 'fixed2';

export const DROPOFF_LABELS: Record<DropoffMode, string> = {
  none: 'Everyone rides to the destination',
  pct80: '80% get off (rounded)',
  fixed1: '1 person gets off',
  fixed2: '2 people get off',
};

export interface DispatchPreviewStopRow {
  idx: number;
  name: string;
  arrived_onboard: number;
  got_off: number;
  boarded: number;
  leaving_onboard: number;
  still_waiting: number;
}

export interface DispatchPreviewBus {
  bus_id: number;
  bus_index: number;
  stops: DispatchPreviewStopRow[];
}

export interface DispatchPreviewSummaryStop {
  idx: number;
  name: string;
  initial_waiting: number;
  total_got_off: number;
  total_boarded: number;
  still_waiting: number;
}

export interface DispatchPreviewResponse {
  simulated_preview: boolean;
  service: string;
  destination: string;
  stop_count: number;
  dropoff_mode: DropoffMode;
  capacity: number;
  required: number;
  budget: number;
  available_reserve: number;
  assigned: number;
  limiting_factor: 'capacity' | 'budget' | 'fleet';
  assigned_reason: string;
  assigned_bus_ids: number[];
  buses: DispatchPreviewBus[];
  summary_stops: DispatchPreviewSummaryStop[];
  totals: {
    waiting: number;
    picked_up: number;
    delivered_to_b: number;
    got_off_earlier: number;
    still_waiting: number;
    balanced_demand: boolean;
    balanced_riders: boolean;
  };
}

export interface AppliedDispatchPlan {
  fingerprint: string;
  service: string;
  from: string;
  to: string;
  stops: Array<{ name: string; waiting: number }>;
  /** Polyline coordinates of the selected BMTC planner path (preview only). */
  path?: LatLngTuple[];
  /** Mapped coordinates for each stop in travel order (same length as stops). */
  stopPositions?: Array<LatLngTuple | null>;
  budget: number;
  capacity: number;
  dropoffMode: DropoffMode;
  preview: DispatchPreviewResponse;
}

/** Places the preview bus at the named stop's mapped coordinate on the path. */
export function resolveBusStopPosition(
  plan: Pick<AppliedDispatchPlan, 'path' | 'stopPositions'>,
  stopIdx: number,
  stopCount: number,
): LatLngTuple | null {
  const mapped = plan.stopPositions?.[stopIdx];
  if (mapped) return mapped;
  const routePath = plan.path ?? [];
  if (routePath.length < 2) return routePath[0] ?? null;
  const fraction = stopCount > 1 ? stopIdx / (stopCount - 1) : 0;
  return interpolatePathPoint(routePath, fraction);
}

function FitRouteBounds({ path }: { path: LatLngTuple[] }) {
  const map = useMap();
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);
  useEffect(() => {
    if (path.length >= 2) {
      map.invalidateSize();
      map.fitBounds(path, { padding: [24, 24], maxZoom: 15 });
    }
  }, [map, path]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      map.invalidateSize();
      if (pathRef.current.length >= 2) {
        map.fitBounds(pathRef.current, { padding: [24, 24], maxZoom: 15 });
      }
    }, 120);
    return () => window.clearTimeout(t);
  }, [map]);
  return null;
}

function interpolatePathPoint(path: LatLngTuple[], fraction: number): LatLngTuple {
  if (path.length === 0) return [12.97, 77.59];
  if (path.length === 1 || fraction <= 0) return path[0];
  if (fraction >= 1) return path[path.length - 1];
  const exact = fraction * (path.length - 1);
  const idx = Math.floor(exact);
  const next = Math.min(path.length - 1, idx + 1);
  const t = exact - idx;
  const a = path[idx];
  const b = path[next];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function DispatchPlanPreview({
  plan,
  currentFingerprint,
  onClear,
}: {
  plan: AppliedDispatchPlan | null;
  currentFingerprint?: string;
  onClear?: () => void;
}) {
  // Flattened sequential playback cursor across all assigned buses and their stops.
  const [stepCursor, setStepCursor] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [prevFingerprint, setPrevFingerprint] = useState<string | null>(plan?.fingerprint ?? null);

  if ((plan?.fingerprint ?? null) !== prevFingerprint) {
    setPrevFingerprint(plan?.fingerprint ?? null);
    setStepCursor(0);
    setPlaying(false);
  }

  const buses = plan?.preview.buses ?? [];
  const totalFrames = buses.reduce((sum, bus) => sum + bus.stops.length, 0);

  useEffect(() => {
    if (!playing || totalFrames === 0) return;
    const timer = window.setInterval(() => {
      setStepCursor((prev) => {
        if (prev + 1 >= totalFrames) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playing, totalFrames]);

  if (!plan) {
    return (
      <section className="lr-card" data-testid="dispatch-plan-empty">
        <h2 className="lr-card-title">Planner dispatch preview</h2>
        <p className="lr-help" style={{ marginBottom: 0 }}>
          No planner path applied yet. Choose a route in <strong>Crowd planner</strong> and click{' '}
          <strong>Apply this plan to fleet</strong> to inspect the 5-step C-computed dispatch preview.
        </p>
      </section>
    );
  }

  const isOutOfDate =
    currentFingerprint !== undefined && currentFingerprint !== plan.fingerprint;
  const { preview } = plan;
  const routePath = plan.path ?? [];

  // Map flat stepCursor -> { busIdx, stopIdx, bus, stop }
  let activeBusIdx = -1;
  let activeStopIdx = -1;
  let activeBus: DispatchPreviewBus | null = null;
  let activeStop: DispatchPreviewStopRow | null = null;
  if (totalFrames > 0) {
    let rem = Math.min(stepCursor, totalFrames - 1);
    for (let bi = 0; bi < buses.length; bi++) {
      const len = buses[bi].stops.length;
      if (rem < len) {
        activeBusIdx = bi;
        activeStopIdx = rem;
        activeBus = buses[bi];
        activeStop = buses[bi].stops[rem];
        break;
      }
      rem -= len;
    }
  }

  const busPosition =
    activeBus && activeStop
      ? resolveBusStopPosition(plan, activeStopIdx, activeBus.stops.length)
      : null;

  return (
    <section className="lr-card" data-testid="dispatch-plan-preview">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <h2 className="lr-card-title" style={{ margin: 0 }}>
          Dispatch preview: {preview.service} ({plan.from} → {preview.destination})
        </h2>
        {onClear && (
          <button type="button" className="lr-btn" onClick={onClear}>
            Clear plan
          </button>
        )}
      </div>
      <p className="lr-help" style={{ marginTop: '0.35rem' }}>
        Preview on the planner path (BMTC GTFS path; does <strong>not</strong> add buses to the live simulation network). Drop-off assumption:{' '}
        <strong>{DROPOFF_LABELS[preview.dropoff_mode]}</strong>.
      </p>

      {isOutOfDate && (
        <div className="lr-note-warn" role="status" data-testid="dispatch-plan-stale" style={{ marginBottom: '0.75rem' }}>
          <strong>Plan out of date:</strong> The trip, crowd, budget, or closures changed in Crowd planner. Re-apply the plan to update these counts.
        </div>
      )}

      {totalFrames > 0 && (
        <div
          data-testid="dispatch-preview-animator"
          style={{
            border: '1px solid #cbd5e1',
            borderRadius: '8px',
            padding: '0.65rem',
            marginBottom: '0.85rem',
            background: '#f8fafc',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
            <button
              type="button"
              className="lr-btn lr-btn--primary"
              disabled={playing}
              onClick={() => {
                if (stepCursor + 1 >= totalFrames) setStepCursor(0);
                setPlaying(true);
              }}
            >
              Play
            </button>
            <button
              type="button"
              className="lr-btn"
              disabled={!playing}
              onClick={() => setPlaying(false)}
            >
              Pause
            </button>
            <button
              type="button"
              className="lr-btn"
              onClick={() => {
                setPlaying(false);
                setStepCursor(0);
              }}
            >
              Restart
            </button>
            <span style={{ fontSize: '0.78rem', color: '#475569', marginLeft: 'auto' }}>
              Preview on planner path · step {Math.min(stepCursor + 1, totalFrames)} of {totalFrames}
            </span>
          </div>

          {activeBus && activeStop && (
            <div
              data-testid="dispatch-live-readout"
              style={{
                fontSize: '0.84rem',
                padding: '0.4rem 0.6rem',
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '6px',
                marginBottom: routePath.length >= 2 ? '0.5rem' : 0,
              }}
            >
              <strong>Bus {activeBus.bus_index} (Reserve #{activeBus.bus_id})</strong> at{' '}
              <strong>{activeStop.name}</strong> · Onboard: <strong>{activeStop.arrived_onboard}</strong> · Got off:{' '}
              <strong>{activeStop.got_off}</strong> · Boarded: <strong>{activeStop.boarded}</strong> · Still waiting:{' '}
              <strong>{activeStop.still_waiting}</strong>
            </div>
          )}

          {routePath.length >= 2 && (
            <div style={{ height: '260px', width: '100%', borderRadius: '6px', overflow: 'hidden' }} data-testid="dispatch-preview-map">
              <MapContainer center={routePath[0]} zoom={12} style={{ height: '100%', width: '100%' }}>
                <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap contributors" />
                <FitRouteBounds path={routePath} />
                <Polyline positions={routePath} pathOptions={{ color: '#095db3', weight: 6, opacity: 0.9 }} />
                <CircleMarker center={routePath[0]} radius={6} pathOptions={{ color: '#075c39', fillOpacity: 1 }}>
                  <Tooltip permanent>Start: {plan.from}</Tooltip>
                </CircleMarker>
                <CircleMarker center={routePath[routePath.length - 1]} radius={6} pathOptions={{ color: '#94391c', fillOpacity: 1 }}>
                  <Tooltip permanent>Destination: {preview.destination}</Tooltip>
                </CircleMarker>
                {busPosition && activeBus && activeStop && (
                  <CircleMarker
                    center={busPosition}
                    radius={10}
                    pathOptions={{ color: '#ffffff', weight: 2.5, fillColor: '#7c3aed', fillOpacity: 1 }}
                  >
                    <Tooltip permanent direction="top">
                      Bus {activeBus.bus_index} (#{activeBus.bus_id}) · {activeStop.name} · {activeStop.leaving_onboard} onboard
                    </Tooltip>
                  </CircleMarker>
                )}
              </MapContainer>
            </div>
          )}
        </div>
      )}

      <ol style={{ display: 'grid', gap: '0.75rem', paddingLeft: '1.25rem', margin: 0 }}>
        <li>
          <strong>Plan received:</strong> Route {preview.service} to {preview.destination} · {preview.stop_count} stops ·{' '}
          {preview.totals.waiting} waiting (pickup stops only; destination excluded).
        </li>
        <li>
          <strong>Capacity checked:</strong> {preview.capacity} seats/bus · {preview.required} required · {preview.budget} budget ·{' '}
          {preview.available_reserve} available reserve.
        </li>
        <li>
          <strong>Buses assigned:</strong>{' '}
          {preview.assigned > 0
            ? `${preview.assigned} bus(es) — IDs: ${preview.assigned_bus_ids.map((id) => `#${id}`).join(', ')}`
            : '0 buses assigned'}
          . Limiting factor: <strong>{preview.limiting_factor}</strong>. {preview.assigned_reason}
        </li>
        <li>
          <strong>Trip in progress (per stop, sequential buses):</strong>
          {preview.buses.length === 0 ? (
            <p className="lr-help" style={{ margin: '0.25rem 0 0' }}>No buses ran.</p>
          ) : (
            preview.buses.map((bus, bi) => (
              <div key={bus.bus_id} style={{ marginTop: '0.5rem' }}>
                <div style={{ fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.2rem' }}>
                  Bus {bus.bus_index} (Reserve #{bus.bus_id})
                </div>
                <div className="lr-table-wrap">
                  <table className="lr-table" aria-label={`Bus ${bus.bus_id} stop trace`}>
                    <thead>
                      <tr>
                        <th scope="col">Stop</th>
                        <th scope="col">Onboard on arrival</th>
                        <th scope="col">Got off</th>
                        <th scope="col">Boarded</th>
                        <th scope="col">Still waiting</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bus.stops.map((st, si) => {
                        const isActiveRow = bi === activeBusIdx && si === activeStopIdx;
                        return (
                          <tr
                            key={`${bus.bus_id}-${st.idx}`}
                            data-testid={`dispatch-row-${bus.bus_id}-${st.idx}`}
                            data-active={isActiveRow ? 'true' : 'false'}
                            style={
                              isActiveRow
                                ? { background: '#dbeafe', outline: '2px solid #095db3', fontWeight: 600 }
                                : undefined
                            }
                          >
                            <th scope="row">{st.name}</th>
                            <td>{st.arrived_onboard}</td>
                            <td>{st.got_off}</td>
                            <td>{st.boarded}</td>
                            <td>{st.still_waiting}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </li>
        <li>
          <strong>Trip completed:</strong> Picked up <strong>{preview.totals.picked_up}</strong> · Delivered to {preview.destination}{' '}
          <strong>{preview.totals.delivered_to_b}</strong> · Got off earlier{' '}
          <strong>{preview.totals.got_off_earlier}</strong> · Still waiting{' '}
          <strong>{preview.totals.still_waiting}</strong>.
          <div className="lr-help" style={{ marginTop: '0.25rem', marginBottom: 0 }}>
            Balance check: {preview.totals.waiting} waiting = {preview.totals.picked_up} picked up + {preview.totals.still_waiting} still waiting{' '}
            ({preview.totals.balanced_demand ? 'ok' : 'mismatch'}) · {preview.totals.picked_up} picked up = {preview.totals.delivered_to_b} delivered + {preview.totals.got_off_earlier} got off earlier{' '}
            ({preview.totals.balanced_riders ? 'ok' : 'mismatch'}).
          </div>
        </li>
      </ol>
    </section>
  );
}
