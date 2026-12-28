import { useMemo, useState } from 'react';
import { ApiError, postJson } from '../api/client';
import { minutesLabel } from '../lib/format';
import { useAppState } from '../state/AppState';
import './enhancements.css';

interface ReplaySideStats {
  served: number;
  still_waiting: number;
  mean_wait_s: number;
  arrived: number;
}

interface ReplayCompareResponse {
  seed: number;
  route: number;
  horizon_min: number;
  used_existing_reserve: boolean;
  baseline: ReplaySideStats;
  with_spare: ReplaySideStats;
}

function formatDelta(value: number, suffix = ''): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value}${suffix}`;
}

/** Side-by-side before-and-after replay comparing the current fleet vs +1 spare bus on a route. */
export function DispatchReplay() {
  const { state, routes, config, connectionStatus } = useAppState();
  const [selectedRoute, setSelectedRoute] = useState<number>(-1);
  const [durationMin, setDurationMin] = useState<number>(120);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReplayCompareResponse | null>(null);

  const recommendedRoute = useMemo(() => {
    const routeList = routes?.routes ?? [];
    if (!routeList.length) return 0;
    const queues = new Map(state?.queues.map((q) => [q.stop, q.waiting]));
    const cap = config?.capacity ?? 60;
    let bestId = routeList[0].id;
    let bestGain = -1;
    for (const route of routeList) {
      const pickups = [...new Set(route.stops)].filter((s) => (queues.get(s) ?? 0) > 0);
      const waiting = pickups.reduce((sum, s) => sum + (queues.get(s) ?? 0), 0);
      const seats = (state?.buses ?? [])
        .filter((b) => b.state === 'running' && b.route === route.id)
        .reduce((sum, b) => sum + Math.max(0, (b.capacity ?? cap) - b.load), 0);
      const gain = Math.min(cap, Math.max(0, waiting - seats));
      if (gain > bestGain) {
        bestGain = gain;
        bestId = route.id;
      }
    }
    return bestId;
  }, [routes, state, config]);

  const activeRoute = selectedRoute >= 0 ? selectedRoute : recommendedRoute;
  const routeName = (id: number) => routes?.routes.find((r) => r.id === id)?.name ?? `R${id + 1}`;

  const handleRun = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await postJson<ReplayCompareResponse>('/api/replay/compare', {
        route: activeRoute,
        duration_min: durationMin,
      });
      setResult(res);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Replay failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="panel-card" data-testid="dispatch-replay">
      <h2>Before-and-after dispatch replay</h2>
      <p className="spare-eta-note">
        Runs two isolated copies of the same scenario (same seed) without altering the live simulation.
      </p>
      <div className="spare-eta-controls">
        <label htmlFor="replay-route">Route</label>
        <select
          id="replay-route"
          value={activeRoute}
          onChange={(e) => setSelectedRoute(Number(e.target.value))}
        >
          {(routes?.routes ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}{r.id === recommendedRoute ? ' (recommended)' : ''}
            </option>
          ))}
          {!routes?.routes.length && <option value={0}>R1</option>}
        </select>
        <label htmlFor="replay-duration">Horizon (min)</label>
        <input
          id="replay-duration"
          type="number"
          min={15}
          max={600}
          value={durationMin}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (Number.isFinite(next)) setDurationMin(Math.min(600, Math.max(15, Math.round(next))));
          }}
        />
        <button
          type="button"
          className="action-btn action-btn--primary"
          disabled={loading || !routes?.routes.length || connectionStatus === 'disconnected'}
          onClick={() => void handleRun()}
        >
          {loading ? 'Running replay…' : 'Run replay'}
        </button>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {result && (
        <>
          <p className="spare-eta-note">
            Seed {result.seed} · {result.horizon_min.toFixed(0)} min window · Target route: {routeName(result.route)}{' '}
            ({result.used_existing_reserve ? 'moved 1 reserve bus' : 'added 1 hypothetical spare bus'}).
          </p>
          <div className="replay-grid">
            <div className="replay-card">
              <h3>Current fleet</h3>
              <div className="replay-metric">
                <span>Passengers served</span>
                <strong>{result.baseline.served}</strong>
              </div>
              <div className="replay-metric">
                <span>Still waiting</span>
                <strong>{result.baseline.still_waiting}</strong>
              </div>
              <div className="replay-metric">
                <span>Average wait</span>
                <strong>{minutesLabel(result.baseline.mean_wait_s)}</strong>
              </div>
            </div>
            <div className="replay-card">
              <h3>With 1 spare on {routeName(result.route)}</h3>
              <div className="replay-metric">
                <span>Passengers served</span>
                <strong>
                  {result.with_spare.served}
                  <span className="replay-delta">
                    ({formatDelta(result.with_spare.served - result.baseline.served)})
                  </span>
                </strong>
              </div>
              <div className="replay-metric">
                <span>Still waiting</span>
                <strong>
                  {result.with_spare.still_waiting}
                  <span className="replay-delta">
                    ({formatDelta(result.with_spare.still_waiting - result.baseline.still_waiting)})
                  </span>
                </strong>
              </div>
              <div className="replay-metric">
                <span>Average wait</span>
                <strong>
                  {minutesLabel(result.with_spare.mean_wait_s)}
                  <span className="replay-delta">
                    ({formatDelta(Number(((result.with_spare.mean_wait_s - result.baseline.mean_wait_s) / 60).toFixed(1)), ' min')})
                  </span>
                </strong>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
