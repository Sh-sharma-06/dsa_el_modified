import { useState } from 'react';
import { ApiError, postJson } from '../api/client';
import type { SimControlResponse } from '../api/types';
import { ClockDisplay } from './ClockDisplay';
import { useAppState } from '../state/AppState';
import '../layoutRedesign.css';

const SPEEDS = [1, 10, 60, 300, 600] as const;

/** Playback bar (Start, Pause, Reset, speed, clock) and R1..R6 route filter chips above the fleet map. */
export function FleetPlaybackBar({
  routeFilter,
  onRouteFilterChange,
}: {
  routeFilter: number | null;
  onRouteFilterChange: (routeId: number | null) => void;
}) {
  const { state, config, routes, connectionStatus, pollStateNow, refreshDashboardNow } = useAppState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const disabled = busy || connectionStatus === 'disconnected';
  const clockMin = state?.clock_min ?? config?.start_min ?? 360;
  const speed = state?.speed ?? 60;
  const routeList = routes?.routes ?? [];
  const isFinished = Boolean(state?.finished);

  const sendControl = async (payload: { action: 'start' | 'pause' | 'reset' | 'speed'; speed?: number }) => {
    setBusy(true);
    setError(null);
    try {
      await postJson<SimControlResponse>('/api/sim/control', payload);
      await Promise.all([pollStateNow(), refreshDashboardNow()]);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Playback control failed.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lr-map-toolbar" data-testid="fleet-playback-bar">
      <div className="lr-playback-group">
        <button
          type="button"
          className="lr-btn lr-btn--primary"
          disabled={disabled || Boolean(state?.running) || isFinished}
          onClick={() => void sendControl({ action: 'start' })}
        >
          Start
        </button>
        <button
          type="button"
          className="lr-btn"
          disabled={disabled || !state?.running}
          onClick={() => void sendControl({ action: 'pause' })}
        >
          Pause
        </button>
        <button
          type="button"
          className="lr-btn"
          disabled={disabled}
          onClick={() => void sendControl({ action: 'reset' })}
        >
          Reset
        </button>
        <label className="lr-inline-select">
          <span>Speed</span>
          <select
            aria-label="Fleet simulation speed"
            value={speed}
            disabled={disabled}
            onChange={(e) => void sendControl({ action: 'speed', speed: Number(e.target.value) })}
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </label>
        <span className="lr-clock-pill" aria-label="Simulated time">
          <ClockDisplay clockMin={clockMin} />
          <small style={{ marginLeft: '0.3rem', color: '#64748b' }}>
            {isFinished ? 'finished' : state?.running ? 'running' : 'paused'}
          </small>
        </span>
      </div>

      <div className="lr-route-chips" role="group" aria-label="Filter routes">
        <button
          type="button"
          className={`lr-chip ${routeFilter === null ? 'lr-chip--active' : ''}`}
          aria-pressed={routeFilter === null}
          onClick={() => onRouteFilterChange(null)}
        >
          All
        </button>
        {(routeList.length > 0 ? routeList.map((r) => r.id) : [0, 1, 2, 3, 4, 5]).map((id) => (
          <button
            key={id}
            type="button"
            className={`lr-chip ${routeFilter === id ? 'lr-chip--active' : ''}`}
            aria-pressed={routeFilter === id}
            onClick={() => onRouteFilterChange(routeFilter === id ? null : id)}
          >
            R{id + 1}
          </button>
        ))}
      </div>

      {error && (
        <p className="lr-error-line" role="alert" style={{ width: '100%', margin: '0.25rem 0 0' }}>
          {error}
        </p>
      )}
    </div>
  );
}
