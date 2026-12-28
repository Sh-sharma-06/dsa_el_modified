import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { crowdApi } from '../api/crowdClient';
import type { Flow, OD, Pattern } from '../api/crowdTypes';
import { heatColor, matrixMax, topDestinations } from '../lib/flow';
import { useAppState } from '../state/AppState';
import { formatErrorText } from './CrowdShared';

type RidePatternChoice = Pattern | 'fixed';
const RIDE_PATTERNS: RidePatternChoice[] = [
  'uniform',
  'short',
  'long',
  'hub',
  'fixed',
];

/** Displays stop passenger flow, top destinations, route OD heatmap, and ride-pattern control. */
export function FlowPanel() {
  const { stops, routes } = useAppState();

  const defaultStop = useMemo(
    () => (stops.find((s) => s.type === 'hub') ?? stops[0])?.idx ?? 0,
    [stops],
  );
  const [chosenStop, setChosenStop] = useState<number | null>(null);
  const selectedStop = chosenStop ?? defaultStop;

  const defaultRoute = routes?.routes[0]?.id ?? 0;
  const [chosenRoute, setChosenRoute] = useState<number | null>(null);
  const selectedRoute = chosenRoute ?? defaultRoute;

  const [ridePattern, setRidePattern] = useState<RidePatternChoice>('uniform');
  const [fixedHops, setFixedHops] = useState<number>(3);
  const [ridePending, setRidePending] = useState<boolean>(false);
  const [rideToast, setRideToast] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const [flowData, setFlowData] = useState<Flow | null>(null);
  const [flowLoading, setFlowLoading] = useState<boolean>(true);
  const [flowError, setFlowError] = useState<unknown>(null);

  const [odData, setOdData] = useState<OD | null>(null);
  const [odLoading, setOdLoading] = useState<boolean>(true);
  const [odError, setOdError] = useState<unknown>(null);

  const flowSeqRef = useRef(0);
  const odSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const seq = ++flowSeqRef.current;
    crowdApi
      .flow(selectedStop)
      .then((data) => {
        if (!cancelled && seq === flowSeqRef.current) {
          setFlowData(data);
          setFlowError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled && seq === flowSeqRef.current) {
          setFlowError(err);
        }
      })
      .finally(() => {
        if (!cancelled && seq === flowSeqRef.current) {
          setFlowLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedStop]);

  useEffect(() => {
    let cancelled = false;
    const seq = ++odSeqRef.current;
    crowdApi
      .od(selectedRoute)
      .then((data) => {
        if (!cancelled && seq === odSeqRef.current) {
          setOdData(data);
          setOdError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled && seq === odSeqRef.current) {
          setOdError(err);
        }
      })
      .finally(() => {
        if (!cancelled && seq === odSeqRef.current) {
          setOdLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRoute]);

  async function submitRidePattern(
    nextPattern: RidePatternChoice,
    nextFixed: number,
  ) {
    const safeFixed =
      Number.isInteger(nextFixed) && nextFixed >= 1 ? nextFixed : 1;
    setRidePattern(nextPattern);
    setRidePending(true);
    setRideToast(null);
    try {
      await crowdApi.ride(nextPattern, safeFixed);
      setRideToast({
        kind: 'success',
        text:
          nextPattern === 'fixed'
            ? `Ride pattern set to fixed (${safeFixed} stops)`
            : `Ride pattern set to ${nextPattern}`,
      });
    } catch (err: unknown) {
      setRideToast({ kind: 'error', text: formatErrorText(err) });
    } finally {
      setRidePending(false);
    }
  }

  const top10 = useMemo(
    () => (flowData ? topDestinations(flowData.destinations, 10) : []),
    [flowData],
  );

  const odMax = useMemo(
    () => (odData ? matrixMax(odData.matrix) : 0),
    [odData],
  );

  const stopName = useCallback(
    (idx: number) => stops.find((s) => s.idx === idx)?.name ?? `Stop ${idx}`,
    [stops],
  );

  const routeOptions = routes?.routes ?? [
    0, 1, 2, 3, 4, 5,
  ].map((id) => ({ id, name: `R${id + 1}` }));

  return (
    <div className="panel-stack" data-testid="flow-panel">
      <section className="panel-card">
        <h2>Ride length pattern</h2>
        <div
          className="btn-row"
          role="group"
          aria-label="Ride length pattern"
        >
          {RIDE_PATTERNS.map((p) => (
            <button
              key={p}
              type="button"
              className={`chip-btn ${ridePattern === p ? 'chip-btn--active' : ''}`}
              aria-pressed={ridePattern === p}
              disabled={ridePending}
              onClick={() => void submitRidePattern(p, fixedHops)}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="form-row">
          <label className="field-group">
            <span>Fixed stop hops</span>
            <input
              type="number"
              aria-label="Fixed stop hops"
              min={1}
              step={1}
              value={fixedHops}
              onChange={(e) => setFixedHops(Number(e.target.value))}
            />
          </label>
          {ridePattern === 'fixed' && (
            <button
              type="button"
              className="action-btn"
              disabled={
                ridePending || !Number.isInteger(fixedHops) || fixedHops < 1
              }
              onClick={() => void submitRidePattern('fixed', fixedHops)}
            >
              Apply fixed hops
            </button>
          )}
        </div>

        {rideToast && (
          <div
            role={rideToast.kind === 'error' ? 'alert' : 'status'}
            className={`toast toast--${rideToast.kind}`}
            data-testid="flow-ride-toast"
          >
            <span>{rideToast.text}</span>
            <button
              type="button"
              className="toast__close"
              onClick={() => setRideToast(null)}
              aria-label="Dismiss notification"
            >
              x
            </button>
          </div>
        )}
      </section>

      <section className="panel-card">
        <div className="panel-header-row">
          <h2>Stop flow &amp; destinations</h2>
          <label className="field-group">
            <span>Stop</span>
            <select
              aria-label="Flow stop"
              value={selectedStop}
              onChange={(e) => setChosenStop(Number(e.target.value))}
            >
              {(stops.length > 0
                ? stops
                : [{ idx: 0, name: 'Stop 0' }]
              ).map((s) => (
                <option key={s.idx} value={s.idx}>
                  {s.idx}: {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {flowLoading && !flowData && (
          <p className="muted-text">Loading stop flow...</p>
        )}
        {Boolean(flowError) && (
          <div role="alert" className="crowd-toast" data-testid="flow-error">
            {formatErrorText(flowError)}
          </div>
        )}

        {flowData && (
          <>
            <div className="kpi-grid" data-testid="flow-kpis">
              <div className="kpi-card">
                <span className="kpi-label">Boarded</span>
                <strong className="kpi-value">{flowData.boarded}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Alighted</span>
                <strong className="kpi-value">{flowData.alighted}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Waiting</span>
                <strong className="kpi-value">{flowData.waiting}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Oldest wait</span>
                <strong className="kpi-value">
                  {(flowData.oldest_wait_s / 60).toFixed(1)} min
                </strong>
              </div>
            </div>

            <h3>Where people get down (top 10)</h3>
            {top10.length === 0 ? (
              <p className="muted-text">
                No destination records for this stop yet.
              </p>
            ) : (
              <div className="chart-box" data-testid="flow-destinations-chart">
                <ResponsiveContainer
                  width="100%"
                  height={230}
                  initialDimension={{ width: 480, height: 230 }}
                >
                  <BarChart
                    data={top10}
                    margin={{ top: 8, right: 12, left: 0, bottom: 50 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis
                      dataKey="name"
                      interval={0}
                      angle={-30}
                      textAnchor="end"
                      tick={{ fontSize: 10 }}
                    />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar
                      dataKey="count"
                      name="Passengers"
                      fill="#0072B2"
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </>
        )}
      </section>

      <section className="panel-card">
        <div className="panel-header-row">
          <h2>Origin-destination matrix</h2>
          <label className="field-group">
            <span>Route</span>
            <select
              aria-label="OD route"
              value={selectedRoute}
              onChange={(e) => setChosenRoute(Number(e.target.value))}
            >
              {routeOptions.map((r) => (
                <option key={r.id} value={r.id}>
                  R{r.id + 1}: {r.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="info-note" data-testid="od-cumulative-note">
          OD counts include every boarded passenger since the start of the
          simulation.
        </p>

        {odLoading && !odData && (
          <p className="muted-text">Loading origin-destination matrix...</p>
        )}
        {Boolean(odError) && (
          <div role="alert" className="crowd-toast" data-testid="od-error">
            {formatErrorText(odError)}
          </div>
        )}

        {odData && odData.stops.length === 0 && (
          <p className="muted-text">No stops on this route.</p>
        )}

        {odData && odData.stops.length > 0 && (
          <>
            <div className="od-legend" data-testid="od-legend">
              <span>0</span>
              <span
                className="od-legend-swatch"
                style={{ backgroundColor: heatColor(0, odMax) }}
                aria-hidden="true"
              />
              <span
                className="od-legend-swatch"
                style={{
                  backgroundColor: heatColor(Math.ceil(odMax / 2), odMax),
                }}
                aria-hidden="true"
              />
              <span
                className="od-legend-swatch"
                style={{ backgroundColor: heatColor(odMax, odMax) }}
                aria-hidden="true"
              />
              <span>Max: {odMax}</span>
            </div>

            <div className="crowd-table">
              <table
                className="data-table od-heatmap-table"
                data-testid="od-heatmap"
              >
                <thead>
                  <tr>
                    <th>From \ To</th>
                    {odData.stops.map((sIdx) => (
                      <th key={`col-${sIdx}`} title={stopName(sIdx)}>
                        {sIdx}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {odData.stops.map((originIdx, rIdx) => (
                    <tr key={`row-${originIdx}`}>
                      <th title={stopName(originIdx)}>
                        {originIdx}: {stopName(originIdx)}
                      </th>
                      {(odData.matrix[rIdx] ?? []).map((val, cIdx) => {
                        const frac = odMax > 0 ? val / odMax : 0;
                        return (
                          <td
                            key={`cell-${originIdx}-${odData.stops[cIdx]}`}
                            className="heat-cell"
                            style={{
                              backgroundColor: heatColor(val, odMax),
                              color: frac > 0.55 ? '#ffffff' : '#0f172a',
                            }}
                          >
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
