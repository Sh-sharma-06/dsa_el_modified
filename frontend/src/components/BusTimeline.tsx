import { useEffect, useState } from 'react';
import { ApiError, getJson } from '../api/client';
import { clockHHMM } from '../lib/format';
import { useAppState } from '../state/AppState';
import './enhancements.css';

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

/** Multi-stop passenger timeline for a selected bus. All drop-off values are labeled as simulated. */
export function BusTimeline() {
  const { state, stops, connectionStatus } = useAppState();
  const buses = state?.buses ?? [];
  const [selectedBusId, setSelectedBusId] = useState<number>(-1);
  const [data, setData] = useState<{ key: string; payload: BusTimelineResponse } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeBusId =
    selectedBusId >= 0 && buses.some((b) => b.id === selectedBusId)
      ? selectedBusId
      : (buses.find((b) => b.state === 'running')?.id ?? buses[0]?.id ?? 0);

  const stopNames = new Map(stops.map((s) => [s.idx, s.name]));
  const refreshKey = `${activeBusId}|${state?.clock_min ? Math.floor(state.clock_min) : 0}`;
  const current = data?.key === refreshKey ? data.payload : null;
  const loading = Boolean(buses.length && connectionStatus !== 'disconnected' && !current && !error);

  useEffect(() => {
    if (!buses.length || connectionStatus === 'disconnected') return;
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
  }, [refreshKey, connectionStatus, buses.length]);

  return (
    <section className="panel-card" data-testid="bus-timeline">
      <h2>
        Multi-stop passenger timeline
        <span className="timeline-badge">Drop-offs simulated</span>
      </h2>
      <p className="spare-eta-note">
        Stop-by-stop history for the selected bus. All drop-off (got off) counts are simulated.
      </p>
      <div className="spare-eta-controls">
        <label htmlFor="timeline-bus">Bus</label>
        <select
          id="timeline-bus"
          value={activeBusId}
          onChange={(e) => setSelectedBusId(Number(e.target.value))}
        >
          {buses.map((b) => (
            <option key={b.id} value={b.id}>
              Bus {b.id} ({b.state})
            </option>
          ))}
          {!buses.length && <option value={0}>Bus 0</option>}
        </select>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {loading && <p>Loading timeline…</p>}
      {current && current.events.length === 0 && (
        <p className="muted-text">No stop visits recorded for Bus {activeBusId} yet.</p>
      )}
      {current && current.events.length > 0 && (
        <div className="csv-table-wrap">
          <table className="data-table" aria-label={`Passenger timeline for Bus ${activeBusId}`}>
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
      )}
    </section>
  );
}
