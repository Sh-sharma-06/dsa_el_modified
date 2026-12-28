import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { crowdApi } from '../api/crowdClient';
import type { Series } from '../api/crowdTypes';
import { usePolling } from '../hooks/usePolling';
import { clockHHMM, minutesLabel, routeColor } from '../lib/format';
import { routeSeriesRows } from '../lib/series';
import { useAppState } from '../state/AppState';
import { formatErrorText } from './CrowdShared';

const SERIES_POLL_MS = 5000;

/** Displays slice-by-slice mean wait, per-route wait comparisons, waiting queues, and full-bus events. */
export function WaitTrackPanel() {
  const { state, routes } = useAppState();
  const [series, setSeries] = useState<Series | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [selectedRoutes, setSelectedRoutes] = useState<number[]>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSeries = useCallback(async () => {
    try {
      const res = await crowdApi.series();
      if (!mountedRef.current) return;
      setSeries(res);
      setError(null);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setError(err);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void loadSeries();
    });
    return () => {
      cancelled = true;
    };
  }, [loadSeries]);

  usePolling(loadSeries, SERIES_POLL_MS);

  const availableRoutes = useMemo(() => {
    if (series && series.routes.length > 0) {
      return series.routes.map((r) => ({
        id: r.route,
        name:
          routes?.routes.find((meta) => meta.id === r.route)?.name ??
          `R${r.route + 1}`,
      }));
    }
    return (routes?.routes ?? []).map((r) => ({ id: r.id, name: r.name }));
  }, [series, routes]);

  const waitRows = useMemo(() => {
    if (!series) return [];
    const activeRouteSeries = series.routes.filter((r) =>
      selectedRoutes.includes(r.route),
    );
    const mergedRoutes = routeSeriesRows(activeRouteSeries);
    const routeByTime = new Map(
      mergedRoutes.map((row) => [Number(row.t_min), row]),
    );

    return series.points.map((p) => ({
      t_min: p.t_min,
      clock: clockHHMM(p.t_min),
      global_mean_wait_min: Number((p.mean_wait_boarded_s / 60).toFixed(2)),
      waiting: p.waiting,
      full_bus_events: p.full_bus_events,
      ...(routeByTime.get(p.t_min) ?? {}),
    }));
  }, [series, selectedRoutes]);

  const toggleRoute = (routeId: number) => {
    setSelectedRoutes((prev) =>
      prev.includes(routeId)
        ? prev.filter((id) => id !== routeId)
        : [...prev, routeId].sort((a, b) => a - b),
    );
  };

  return (
    <div className="panel-stack" data-testid="wait-track-panel">
      <section className="panel-card">
        <div className="panel-header-row">
          <h2>Wait track</h2>
          <div className="metric-chip">
            <span className="metric-label">Current P95 wait</span>
            <strong className="metric-value" data-testid="wait-track-p95">
              {state ? minutesLabel(state.summary.p95_s) : 'N/A'}
            </strong>
          </div>
        </div>
        <p className="info-note" data-testid="warmup-note">
          The first 30 minutes of simulation are warm-up.
        </p>

        {availableRoutes.length > 0 && (
          <fieldset className="route-multiselect">
            <legend>Per-route mean wait lines</legend>
            {availableRoutes.map((r) => (
              <label key={r.id}>
                <input
                  type="checkbox"
                  checked={selectedRoutes.includes(r.id)}
                  onChange={() => toggleRoute(r.id)}
                />
                R{r.id + 1}: {r.name}
              </label>
            ))}
          </fieldset>
        )}
      </section>

      {Boolean(error) && (
        <div
          role="alert"
          className="crowd-toast"
          data-testid="wait-track-error"
        >
          {formatErrorText(error)}
        </div>
      )}

      {series === null && !error ? (
        <div className="panel-card" data-testid="wait-track-loading">
          Loading wait time series...
        </div>
      ) : series !== null && series.points.length === 0 ? (
        <div className="panel-card" data-testid="wait-track-empty">
          No completed 15-minute slices recorded yet.
        </div>
      ) : (
        <>
          <section className="panel-card">
            <h3>Mean wait of boarded passengers per slice (minutes)</h3>
            <div className="chart-box" data-testid="wait-mean-chart">
              <div className="series-summary">
                <span>
                  Active lines: Global mean wait (min)
                  {selectedRoutes.map((id) => `, R${id + 1} mean wait (min)`).join('')}
                </span>
              </div>
              <ResponsiveContainer
                width="100%"
                height={230}
                initialDimension={{ width: 480, height: 230 }}
              >
                <LineChart
                  data={waitRows}
                  margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="clock" />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="global_mean_wait_min"
                    name="Global mean wait (min)"
                    stroke="#0f172a"
                    strokeWidth={2.5}
                    dot={false}
                    isAnimationActive={false}
                  />
                  {selectedRoutes.map((routeId) => (
                    <Line
                      key={routeId}
                      type="monotone"
                      dataKey={`r${routeId}`}
                      name={`R${routeId + 1} mean wait (min)`}
                      stroke={routeColor(routeId)}
                      strokeWidth={2}
                      connectNulls={false}
                      dot={false}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="panel-card">
            <h3>Passengers waiting &amp; full-bus events per slice</h3>
            <div className="chart-box" data-testid="wait-queue-chart">
              <ResponsiveContainer
                width="100%"
                height={230}
                initialDimension={{ width: 480, height: 230 }}
              >
                <ComposedChart
                  data={waitRows}
                  margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="clock" />
                  <YAxis yAxisId="left" allowDecimals={false} />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    allowDecimals={false}
                  />
                  <Tooltip />
                  <Bar
                    yAxisId="right"
                    dataKey="full_bus_events"
                    name="Full-bus events"
                    fill="#d97706"
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="waiting"
                    name="Passengers waiting"
                    stroke="#0072B2"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
