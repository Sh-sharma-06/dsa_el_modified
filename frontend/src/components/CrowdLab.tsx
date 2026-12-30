import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { crowdApi } from '../api/crowdClient';
import type {
  DrillRequest,
  DrillResponse,
  Metric,
  Pattern,
} from '../api/crowdTypes';
import {
  bandFor,
  chartRows,
  crowdSentence,
  fastestFor,
  metricValue,
  recommendFor,
} from '../lib/crowd';
import { DEFAULT_BUS_CAPACITY } from '../lib/routeGraph';
import { useAppState } from '../state/AppState';
import { ErrorToast } from './CrowdShared';
import './crowd.css';

const PATTERNS: Pattern[] = ['short', 'uniform', 'long', 'hub'];

const PATTERN_COLORS: Record<Pattern, string> = {
  short: '#087f72',
  uniform: '#3c68b4',
  long: '#af481e',
  hub: '#843bab',
};

export const FLAT_BAND_NOTE =
  'Ride length does not change boarding time for a single crowded stop; it changes delivery time. Switch the metric or run the drill for every stop of the route.';

const DISCLAIMER =
  'Simulated drill of the crowd you entered. It uses only the buses assigned to this route at even spacing and does not dispatch extra or reserve buses. Arrivals are off unless background demand is checked.';

interface DrillChartRow {
  buses: number;
  short?: number | null;
  uniform?: number | null;
  long?: number | null;
  hub?: number | null;
  range: [number, number] | null;
}

/** Renders drill results: chart with pattern band, clearance sentence, table, and alighting bar chart. */
export function DrillResults({
  data,
  request,
  metric,
}: {
  data: DrillResponse;
  request: DrillRequest;
  metric: Metric;
}) {
  const { stops, routes } = useAppState();
  const [selected, setSelected] = useState<Pattern>(
    data.patterns[0]?.pattern ?? 'short',
  );

  const pattern =
    data.patterns.find((p) => p.pattern === selected) ?? data.patterns[0];

  const band = useMemo(
    () => bandFor(data.patterns, metric),
    [data, metric],
  );

  const rows = useMemo<DrillChartRow[]>(() => {
    return chartRows(data.patterns, metric).map((row, idx) => {
      const b = band[idx];
      return {
        ...row,
        range:
          b && b.min !== null && b.max !== null ? [b.min, b.max] : null,
      };
    });
  }, [data, metric, band]);

  const alight = useMemo(() => {
    const routeStops =
      routes?.routes.find((r) => r.id === data.route)?.stops ??
      stops
        .filter((s) => s.route === data.route)
        .sort((a, b) => a.pos - b.pos)
        .map((s) => s.idx);
    return routeStops.map((idx) => ({
      name: stops.find((s) => s.idx === idx)?.name ?? String(idx),
      value: pattern?.alight_by_stop[idx] ?? 0,
    }));
  }, [routes, stops, data.route, pattern]);

  const recommendations = useMemo(
    () =>
      data.patterns.map((p) => ({
        pattern: p.pattern,
        k: recommendFor(p.results, request.target_clear_min, metric),
      })),
    [data.patterns, request.target_clear_min, metric],
  );

  const recommendationFor = (name: Pattern): number | null =>
    recommendations.find((r) => r.pattern === name)?.k ?? null;

  const hasShort = data.patterns.some((p) => p.pattern === 'short');
  const hasLong = data.patterns.some((p) => p.pattern === 'long');
  const best =
    metric === 'board' ? data.recommended_best : recommendationFor('short');
  const worst =
    metric === 'board' ? data.recommended_worst : recommendationFor('long');
  const hasBothBounds = hasShort && hasLong;

  const mismatch =
    metric === 'board' &&
    ((hasShort && best !== recommendationFor('short')) ||
      (hasLong && worst !== recommendationFor('long')));

  const gaps = useMemo(
    () =>
      data.patterns.flatMap((p) =>
        p.results
          .filter((r) => !r.cleared)
          .map((r) => `${p.pattern} (${r.buses} ${r.buses === 1 ? 'bus' : 'buses'})`),
      ),
    [data.patterns],
  );

  const flatBand =
    data.patterns.length > 1 &&
    band.some((r) => r.min !== null) &&
    band.every((r) => r.min === r.max);

  const allResults = useMemo(
    () => data.patterns.flatMap((p) => p.results),
    [data.patterns],
  );

  return (
    <section className="panel-card crowd-results" aria-label="Drill results">
      <h3>{data.route_name}</h3>
      <p data-testid="drill-assumptions">{data.assumptions}</p>

      {!pattern ? (
        <p>No recorded results for the selected patterns.</p>
      ) : (
        <>
          <p className="crowd-summary" data-testid="crowd-sentence">
            {hasBothBounds
              ? crowdSentence(
                  best,
                  worst,
                  request.target_clear_min,
                  request.max_buses,
                  metric,
                  fastestFor(allResults, metric),
                  data.crowd_total,
                )
              : recommendations
                  .map(
                    (r) =>
                      `${r.pattern}: ${r.k === null ? 'target not reached' : `${r.k} buses`}`,
                  )
                  .join(' · ')}
          </p>

          {mismatch && (
            <div role="alert" className="panel-error">
              Server and computed boarding recommendations differ.
            </div>
          )}

          <h4>
            {metric === 'board' ? 'Boarding clearance' : 'Delivery'} by fleet
            size (minutes)
          </h4>
          <div data-testid="drill-chart">
            <ResponsiveContainer
              width="100%"
              height={230}
              initialDimension={{ width: 480, height: 230 }}
            >
              <ComposedChart
                data={rows}
                margin={{ left: 0, right: 15, bottom: 10 }}
              >
                <CartesianGrid strokeDasharray="3 4" />
                <XAxis
                  dataKey="buses"
                  label={{
                    value: 'Buses',
                    position: 'insideBottom',
                    offset: -8,
                  }}
                />
                <YAxis width={40} />
                <Tooltip />
                <Area
                  dataKey="range"
                  name="Pattern range"
                  stroke="none"
                  fill="#c4d8df"
                  isAnimationActive={false}
                />
                <ReferenceLine
                  y={request.target_clear_min}
                  stroke="#45454a"
                  strokeDasharray="5 4"
                  label="Target"
                />
                {data.patterns.map((p) => (
                  <Line
                    key={p.pattern}
                    dataKey={p.pattern}
                    stroke={PATTERN_COLORS[p.pattern]}
                    strokeWidth={2}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                ))}
                {recommendations.map(({ pattern: pat, k }) => {
                  if (k === null) return null;
                  const yVal = rows.find((r) => r.buses === k)?.[pat];
                  if (typeof yVal !== 'number') return null;
                  return (
                    <ReferenceDot
                      key={pat}
                      x={k}
                      y={yVal}
                      r={5}
                      fill={PATTERN_COLORS[pat]}
                    />
                  );
                })}
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <p className="muted-text">
            {data.patterns.map((p) => p.pattern).join(' / ')} · Shaded area shows
            the range across patterns.
          </p>

          {gaps.length > 0 && (
            <p data-testid="drill-uncleared-list">
              Not cleared within the horizon: {gaps.join(', ')}.
            </p>
          )}

          {flatBand && (
            <p className="info-note" data-testid="flat-band-note">
              {FLAT_BAND_NOTE}
            </p>
          )}

          <label>
            <span>Table and alighting pattern</span>
            <select
              aria-label="Table and alighting pattern"
              value={pattern.pattern}
              onChange={(e) => setSelected(e.target.value as Pattern)}
            >
              {data.patterns.map((p) => (
                <option key={p.pattern} value={p.pattern}>
                  {p.pattern}
                </option>
              ))}
            </select>
          </label>

          <div className="crowd-table">
            <table data-testid="drill-results-table">
              <thead>
                <tr>
                  <th>Buses</th>
                  <th>Board min</th>
                  <th>Delivered min</th>
                  <th>Mean wait (s)</th>
                  <th>Max wait (s)</th>
                  <th>Full-bus events</th>
                  <th>Still waiting</th>
                </tr>
              </thead>
              <tbody>
                {pattern.results.map((r) => (
                  <tr key={r.buses}>
                    <th>{r.buses}</th>
                    {(['board', 'delivered'] as const).map((m) => (
                      <td key={m}>
                        {metricValue(r, m) < 0
                          ? '—'
                          : metricValue(r, m).toFixed(1)}
                      </td>
                    ))}
                    <td>{r.mean_wait_s.toFixed(1)}</td>
                    <td>{r.max_wait_s.toFixed(1)}</td>
                    <td>{r.full_bus_events}</td>
                    <td>{r.still_waiting}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h4>People getting off by stop</h4>
          <div data-testid="drill-alight-chart">
            <ResponsiveContainer
              width="100%"
              height={190}
              initialDimension={{ width: 480, height: 190 }}
            >
              <BarChart data={alight}>
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis width={40} />
                <Tooltip />
                <Bar
                  dataKey="value"
                  name="Alighted"
                  fill="#087f72"
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </section>
  );
}

/** Crowd evacuation drill lab for testing fleet requirements under varying ride patterns. */
export function CrowdLab({ initialStop }: { initialStop?: number }) {
  const { stops, state, config, crowdStopIdx, setCrowdStopIdx, pollStateNow } = useAppState();
  const [localChosen, setLocalChosen] = useState<number | undefined>(initialStop);

  const defaultStop = (stops.find((s) => s.type === 'hub') ?? stops[0])?.idx;
  const stop = crowdStopIdx ?? localChosen ?? defaultStop;

  const [scope, setScope] = useState<DrillRequest['scope']>('stop');
  const [count, setCount] = useState<number>(300);
  const [capacity, setCapacity] = useState<number>(config?.capacity ?? DEFAULT_BUS_CAPACITY);
  const [maxBuses, setMaxBuses] = useState<number>(8);
  const [targetMin, setTargetMin] = useState<number>(30);
  const [selectedPatterns, setSelectedPatterns] = useState<Pattern[]>([
    'short',
    'uniform',
    'long',
  ]);
  const [background, setBackground] = useState<boolean>(false);
  const [metric, setMetric] = useState<Metric>('board');
  const [pending, setPending] = useState<boolean>(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<{
    data: DrillResponse;
    request: DrillRequest;
  } | null>(null);

  const countValid = Number.isInteger(count) && count >= 1 && count <= 5000;
  const canRun =
    !pending &&
    selectedPatterns.length > 0 &&
    stop !== undefined &&
    countValid &&
    capacity >= 1 &&
    maxBuses >= 1 &&
    maxBuses <= 12 &&
    targetMin >= 0;

  const [injecting, setInjecting] = useState(false);
  const [injectionStatus, setInjectionStatus] = useState('');
  async function addToLiveStop() {
    if (stop === undefined || !countValid || injecting) return;
    setInjecting(true);
    setError(null);
    setInjectionStatus('');
    try {
      const added = await crowdApi.inject(stop, count);
      const name = stops.find(s => s.idx === added.stop)?.name ?? String(added.stop);
      setInjectionStatus(`Added ${added.count} people at ${name}.`);
      await pollStateNow();
    } catch (err) {
      setError(err);
    } finally {
      setInjecting(false);
    }
  }

  async function runDrill() {
    if (!canRun || stop === undefined) return;
    const horizonMin = 240;
    const rawStart = Math.ceil((state?.clock_min ?? 360) / 15) * 15;
    const startMin = Math.max(0, Math.min(1440 - horizonMin, rawStart));
    const request: DrillRequest = {
      stop,
      scope,
      count,
      start_min: startMin,
      capacity,
      patterns: selectedPatterns,
      max_buses: maxBuses,
      horizon_min: horizonMin,
      target_clear_min: targetMin,
      background,
    };
    setPending(true);
    setError(null);
    try {
      const data = await crowdApi.drill(request);
      setResult({ data, request });
    } catch (err: unknown) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="crowd-panel" data-testid="crowd-lab">
      <form
        className="panel-card"
        onSubmit={(e) => {
          e.preventDefault();
          void runDrill();
        }}
      >
        <h2>Crowd lab</h2>
        <p data-testid="crowd-disclaimer">{DISCLAIMER}</p>

        <fieldset disabled={pending}>
          <label>
            <span>Starting stop</span>
            <select
              aria-label="Starting stop"
              value={stop ?? ''}
              onChange={(e) => {
                const idx = Number(e.target.value);
                setLocalChosen(idx);
                setCrowdStopIdx(idx);
              }}
            >
              {stops.map((s) => (
                <option key={s.idx} value={s.idx}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {stops.length === 0 && (
            <p className="muted-text">Waiting for stop data.</p>
          )}

          <fieldset>
            <legend>Injection scope</legend>
            {(['stop', 'route'] as const).map((val) => (
              <label key={val}>
                <input
                  type="radio"
                  name="scope"
                  checked={scope === val}
                  onChange={() => setScope(val)}
                />
                {val === 'stop' ? 'This stop' : 'Every stop on this route'}
              </label>
            ))}
          </fieldset>

          <label>
            <span>Crowd size</span>
            <input
              aria-label="Crowd size"
              type="number"
              min={1}
              max={5000}
              required
              value={Number.isFinite(count) ? count : ''}
              onChange={(e) => setCount(Number(e.target.value))}
            />
          </label>
          <input
            aria-label="Crowd size slider"
            type="range"
            min={10}
            max={2000}
            value={Math.min(2000, Math.max(10, Number.isFinite(count) ? count : 10))}
            onChange={(e) => setCount(Number(e.target.value))}
          />

          <div className="crowd-fields">
            <label>
              <span>Capacity</span>
              <input
                aria-label="Capacity"
                type="number"
                required
                min={1}
                value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))}
              />
            </label>
            <label>
              <span>Max buses</span>
              <input
                aria-label="Max buses"
                type="number"
                required
                min={1}
                max={12}
                value={maxBuses}
                onChange={(e) => setMaxBuses(Number(e.target.value))}
              />
            </label>
            <label>
              <span>Target minutes</span>
              <input
                aria-label="Target minutes"
                type="number"
                required
                min={0}
                value={targetMin}
                onChange={(e) => setTargetMin(Number(e.target.value))}
              />
            </label>
          </div>

          <fieldset>
            <legend>Ride patterns</legend>
            {PATTERNS.map((p) => (
              <label key={p}>
                <input
                  type="checkbox"
                  checked={selectedPatterns.includes(p)}
                  onChange={() =>
                    setSelectedPatterns((prev) =>
                      PATTERNS.filter((x) =>
                        x === p ? !prev.includes(x) : prev.includes(x),
                      ),
                    )
                  }
                />
                {p}
                {p === 'short'
                  ? ' (best case)'
                  : p === 'long'
                    ? ' (worst case)'
                    : ''}
              </label>
            ))}
          </fieldset>
          {selectedPatterns.length === 0 && (
            <p className="error-text">Select at least one ride pattern.</p>
          )}

          <label>
            <input
              type="checkbox"
              checked={background}
              onChange={(e) => setBackground(e.target.checked)}
            />
            Background demand
          </label>
        </fieldset>

        <section aria-label="Live crowd adjustment">
          <h3>Live crowd adjustment</h3>
          <button type="button" onClick={() => void addToLiveStop()}
            disabled={injecting || !countValid || stop === undefined}>
            {injecting ? 'Adding people…' : 'Add crowd to selected stop now'}
          </button>
          {injectionStatus && <p role="status">{injectionStatus}</p>}
        </section>
        <button type="submit" disabled={!canRun}>
          {pending ? 'Running drill…' : 'Run drill'}
        </button>
        {pending && (
          <p role="status" className="muted-text">
            Running drill simulation…
          </p>
        )}
      </form>

      <ErrorToast error={error} />

      <fieldset className="panel-card">
        <legend>Clearance metric</legend>
        {(['board', 'delivered'] as const).map((m) => (
          <label key={m}>
            <input
              type="radio"
              name="metric"
              checked={metric === m}
              onChange={() => setMetric(m)}
            />
            {m === 'board' ? 'Boarding cleared' : 'Everyone delivered'}
          </label>
        ))}
      </fieldset>

      {result ? (
        <DrillResults
          data={result.data}
          request={result.request}
          metric={metric}
        />
      ) : (
        <p className="muted-text">Run a drill to see fleet recommendations.</p>
      )}
    </div>
  );
}
