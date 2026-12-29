import { useEffect, useState } from 'react';
import { ApiError, getJson } from '../api/client';
import { clockHHMM } from '../lib/format';
import { useAppState } from '../state/AppState';
import './enhancements.css';
import '../layoutRedesign.css';

interface TimelineEvent {
  time_min: number;
  route: number;
  stop_idx: number;
  stop_name: string;
  onboard_before: number;
  got_off: number;
  got_off_simulated: boolean;
  boarded: number;
  left_waiting: number;
}

interface BusTimelineResponse {
  bus_id: number;
  drop_offs_simulated: boolean;
  events: TimelineEvent[];
}

/** Visual horizontal stop timeline for a selected bus ("Where are the passengers?"). */
export function BusTimeline() {
  const { state, stops, connectionStatus } = useAppState();
  const [showAllBuses, setShowAllBuses] = useState(false);
  const [selectedBusId, setSelectedBusId] = useState<number>(-1);
  const [data, setData] = useState<{ key: string; payload: BusTimelineResponse } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const allBuses = state?.buses ?? [];
  const busesWithPax = allBuses.filter((b) => b.load > 0);
  const buses = showAllBuses ? allBuses : busesWithPax;

  const activeBusId =
    selectedBusId >= 0 && buses.some((b) => b.id === selectedBusId)
      ? selectedBusId
      : (buses[0]?.id ?? allBuses[0]?.id ?? 0);

  const stopNames = new Map(stops.map((s) => [s.idx, s.name]));
  const refreshKey = `${activeBusId}|${state?.clock_min ? Math.floor(state.clock_min) : 0}`;
  const current = data?.key === refreshKey ? data.payload : null;
  const totalPaxInSystem =
    allBuses.reduce((sum, b) => sum + b.load, 0) +
    (state?.queues ?? []).reduce((sum, q) => sum + q.waiting, 0);

  useEffect(() => {
    if (!allBuses.length || connectionStatus === 'disconnected') return;
    let active = true;
    getJson<BusTimelineResponse>(`/api/bus/${activeBusId}/timeline`)
      .then((res) => {
        if (!active) return;
        setData({ key: refreshKey, payload: res });
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load bus timeline.');
      });
    return () => {
      active = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, connectionStatus, allBuses.length]);

  const noPassengersYet = !state?.running && totalPaxInSystem === 0 && (!current || current.events.length === 0);

  return (
    <section className="lr-card" data-testid="bus-timeline">
      <h2 className="lr-card-title">
        Where are the passengers?
        <span className="timeline-badge">Drop-offs simulated</span>
      </h2>
      {noPassengersYet ? (
        <p className="lr-status-line">No passengers yet. Press Start.</p>
      ) : (
        <>
          <div className="spare-eta-controls">
            <label htmlFor="timeline-bus">Bus</label>
            <select
              id="timeline-bus"
              value={activeBusId}
              onChange={(e) => setSelectedBusId(Number(e.target.value))}
            >
              {buses.map((b) => (
                <option key={b.id} value={b.id}>
                  Bus {b.id} ({b.load} onboard)
                </option>
              ))}
              {!buses.length && <option value={activeBusId}>Bus {activeBusId}</option>}
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showAllBuses}
                onChange={(e) => setShowAllBuses(e.target.checked)}
              />
              Show empty buses
            </label>
          </div>
          {error && <p className="lr-error-line" role="alert">{error}</p>}
          {current && current.events.length === 0 && (
            <p className="lr-help">No stop visits recorded for Bus {activeBusId} yet.</p>
          )}
          {current && current.events.length > 0 && (
            <>
              <div className="lr-stop-line" aria-label={`Horizontal stop line for Bus ${activeBusId}`}>
                {current.events.slice(-10).map((ev, idx) => {
                  const onboardAfter = Math.max(0, ev.onboard_before - ev.got_off + ev.boarded);
                  return (
                    <div key={`${ev.time_min}-${ev.stop_idx}-${idx}`} className="lr-stop-node">
                      <div className="lr-stop-dot" />
                      <div className="lr-stop-name">{ev.stop_name || stopNames.get(ev.stop_idx) || `Stop ${ev.stop_idx}`}</div>
                      <div className="lr-stop-time">{clockHHMM(ev.time_min)}</div>
                      <div className="lr-stop-stats">
                        <span>+{ev.boarded} on</span>
                        <span>−{ev.got_off} off (sim)</span>
                        <span><strong>{onboardAfter}</strong> inside</span>
                        {ev.left_waiting > 0 && <span className="lr-stop-left">{ev.left_waiting} left</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
              <details className="lr-details">
                <summary>Show details</summary>
                <div className="lr-table-wrap">
                  <table className="lr-table" aria-label={`Passenger timeline for Bus ${activeBusId}`}>
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Stop</th>
                        <th>Onboard before</th>
                        <th>Got off (simulated)</th>
                        <th>Boarded</th>
                        <th>Left waiting</th>
                      </tr>
                    </thead>
                    <tbody>
                      {current.events.map((ev, idx) => (
                        <tr key={`${ev.time_min}-${ev.stop_idx}-${idx}`}>
                          <td>{clockHHMM(ev.time_min)}</td>
                          <th scope="row">{ev.stop_name || stopNames.get(ev.stop_idx) || `Stop ${ev.stop_idx}`}</th>
                          <td>{ev.onboard_before}</td>
                          <td>{ev.got_off} (sim)</td>
                          <td>{ev.boarded}</td>
                          <td>{ev.left_waiting}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          )}
        </>
      )}
    </section>
  );
}
