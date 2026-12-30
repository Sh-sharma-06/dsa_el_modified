import { useMemo, useState } from 'react';
import { ApiError, postJson } from '../api/client';
import { minutesLabel } from '../lib/format';
import { DEFAULT_BUS_CAPACITY } from '../lib/routeGraph';
import { useAppState } from '../state/AppState';
import type { DemoSurgeInfo } from './DemoModeButton';
import './enhancements.css';
import '../layoutRedesign.css';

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
  has_surge?: boolean;
  surge_stop?: number;
  surge_count?: number;
  baseline: ReplaySideStats;
  with_spare: ReplaySideStats;
}

/** Visual side-by-side comparison: WITHOUT vs WITH one spare bus, using same-seed replay. */
export function DispatchReplay({ demoSurge = null }: { demoSurge?: DemoSurgeInfo | null }) {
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
    const cap = config?.capacity ?? DEFAULT_BUS_CAPACITY;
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
      const body: Record<string, number> = {
        route: activeRoute,
        duration_min: durationMin,
      };
      if (demoSurge && demoSurge.count > 0) {
        body.stop = demoSurge.stop;
        body.count = demoSurge.count;
      }
      const res = await postJson<ReplayCompareResponse>('/api/replay/compare', body);
      setResult(res);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Replay failed.');
    } finally {
      setLoading(false);
    }
  };

  const maxServed = result ? Math.max(1, result.baseline.served, result.with_spare.served) : 1;
  const maxWait = result ? Math.max(1, result.baseline.still_waiting, result.with_spare.still_waiting) : 1;
  const maxMean = result ? Math.max(1, result.baseline.mean_wait_s, result.with_spare.mean_wait_s) : 1;

  const conclusion = (() => {
    if (!result) return '';
    const waitDiffS = result.with_spare.mean_wait_s - result.baseline.mean_wait_s;
    const waitDiffMin = waitDiffS / 60;
    const servedDiff = result.with_spare.served - result.baseline.served;
    if (waitDiffS > 30 || servedDiff < -5) {
      return `With the extra bus, average wait is worse by ${Math.abs(waitDiffMin).toFixed(1)} min (${servedDiff >= 0 ? '+' : ''}${servedDiff} served).`;
    }
    if (Math.abs(waitDiffS) <= 30 && Math.abs(servedDiff) <= 10) {
      return `The difference is small: average wait changes by ${waitDiffMin.toFixed(1)} min and served riders change by ${servedDiff >= 0 ? '+' : ''}${servedDiff}.`;
    }
    return `Adding 1 spare bus helps: ${servedDiff >= 0 ? '+' : ''}${servedDiff} riders served and ${Math.abs(waitDiffMin).toFixed(1)} min ${waitDiffS <= 0 ? 'lower' : 'higher'} average wait.`;
  })();

  return (
    <section className="lr-card" data-testid="dispatch-replay">
      <h2 className="lr-card-title">What happens without the extra bus?</h2>
      <p className="lr-help">
        Runs two isolated copies of the same scenario (same seed, simulated) without changing the live fleet.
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
          className="lr-btn lr-btn--primary"
          disabled={loading || !routes?.routes.length || connectionStatus === 'disconnected'}
          onClick={() => void handleRun()}
        >
          {loading ? 'Running replay…' : 'Run replay'}
        </button>
      </div>
      {demoSurge && (
        <p className="lr-help" style={{ marginTop: 0 }}>
          Demo surge active: replay will inject <strong>{demoSurge.count} riders at {demoSurge.stopName}</strong> into both copies.
        </p>
      )}
      {error && <p className="lr-error-line" role="alert">{error}</p>}
      {result && (
        <>
          <p className="lr-status-line" role="status">
            <strong>{conclusion}</strong>{' '}
            <span style={{ color: '#64748b' }}>
              (Seed {result.seed}, {result.horizon_min.toFixed(0)} min,{' '}
              {result.has_surge ? `with ${result.surge_count}-rider surge at stop ${result.surge_stop}` : 'baseline scenario without demo surge'}.)
            </span>
          </p>
          <div className="replay-grid">
            <div className="replay-card">
              <h3>WITHOUT extra bus</h3>
              <div className="lr-bar-row" style={{ marginBottom: '0.45rem' }}>
                <div className="lr-bar-head"><span>People served</span><strong>{result.baseline.served}</strong></div>
                <div className="lr-bar-track"><div className="lr-bar-fill" style={{ width: `${(result.baseline.served / maxServed) * 100}%` }} /></div>
              </div>
              <div className="lr-bar-row" style={{ marginBottom: '0.45rem' }}>
                <div className="lr-bar-head"><span>Still waiting</span><strong>{result.baseline.still_waiting}</strong></div>
                <div className="lr-bar-track"><div className="lr-bar-fill lr-bar-fill--red" style={{ width: `${(result.baseline.still_waiting / maxWait) * 100}%` }} /></div>
              </div>
              <div className="lr-bar-row">
                <div className="lr-bar-head"><span>Average wait</span><strong>{minutesLabel(result.baseline.mean_wait_s)}</strong></div>
                <div className="lr-bar-track"><div className="lr-bar-fill" style={{ width: `${(result.baseline.mean_wait_s / maxMean) * 100}%` }} /></div>
              </div>
            </div>
            <div className="replay-card">
              <h3>WITH 1 extra bus ({routeName(result.route)})</h3>
              <div className="lr-bar-row" style={{ marginBottom: '0.45rem' }}>
                <div className="lr-bar-head"><span>People served</span><strong>{result.with_spare.served}</strong></div>
                <div className="lr-bar-track"><div className="lr-bar-fill lr-bar-fill--best" style={{ width: `${(result.with_spare.served / maxServed) * 100}%` }} /></div>
              </div>
              <div className="lr-bar-row" style={{ marginBottom: '0.45rem' }}>
                <div className="lr-bar-head"><span>Still waiting</span><strong>{result.with_spare.still_waiting}</strong></div>
                <div className="lr-bar-track"><div className="lr-bar-fill lr-bar-fill--red" style={{ width: `${(result.with_spare.still_waiting / maxWait) * 100}%` }} /></div>
              </div>
              <div className="lr-bar-row">
                <div className="lr-bar-head"><span>Average wait</span><strong>{minutesLabel(result.with_spare.mean_wait_s)}</strong></div>
                <div className="lr-bar-track"><div className="lr-bar-fill lr-bar-fill--best" style={{ width: `${(result.with_spare.mean_wait_s / maxMean) * 100}%` }} /></div>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
