import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getJson } from '../api/client';
import type { EvalResponse } from '../api/types';
import { minutesLabel } from '../lib/format';
import '../layoutRedesign.css';

/** Visual policy comparison and demand forecast accuracy blocks backed by /api/eval. */
export function FleetEvalInsights() {
  const [evalData, setEvalData] = useState<EvalResponse | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let active = true;
    getJson<EvalResponse>('/api/eval')
      .then((res) => {
        if (!active) return;
        setEvalData(res);
        setMissing(false);
      })
      .catch(() => {
        if (active) setMissing(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const normalScenario = evalData?.scenarios[0];
  const policyChart = (normalScenario?.policies ?? []).map((p) => ({
    name: p.name.replace(/_/g, ' '),
    waitMin: Number((p.mean / 60).toFixed(2)),
    meanS: p.mean,
  }));

  const cold = evalData?.coldstart;
  const findModel = (list: typeof cold extends undefined ? never : NonNullable<typeof cold>['seen'], kind: 'rf' | 'ma') =>
    list.find((m) => {
      const name = m.model.toLowerCase();
      return kind === 'rf'
        ? name === 'random_forest' || name.includes('forest') || name === 'rf'
        : name === 'moving_average' || name.includes('moving') || name === 'ma';
    });
  const seenRf = cold ? findModel(cold.seen, 'rf') : undefined;
  const seenMa = cold ? findModel(cold.seen, 'ma') : undefined;
  const unseenRf = cold ? findModel(cold.unseen, 'rf') : undefined;
  const unseenMa = cold ? findModel(cold.unseen, 'ma') : undefined;

  const hasForecastData = Boolean(
    seenRf || seenMa || unseenRf || unseenMa,
  );
  const forecastChart = hasForecastData
    ? [
        {
          split: 'Seen stops',
          RF: Number((seenRf?.mae_lambda ?? seenRf?.mae_noisy ?? 0).toFixed(3)),
          MA: Number((seenMa?.mae_lambda ?? seenMa?.mae_noisy ?? 0).toFixed(3)),
        },
        {
          split: 'Unseen stops',
          RF: Number((unseenRf?.mae_lambda ?? unseenRf?.mae_noisy ?? 0).toFixed(3)),
          MA: Number((unseenMa?.mae_lambda ?? unseenMa?.mae_noisy ?? 0).toFixed(3)),
        },
      ]
    : [];

  const winner = (a?: number, b?: number, aName = 'Random Forest', bName = 'Moving average') => {
    if (a === undefined || b === undefined) return 'comparison unavailable';
    if (Math.abs(a - b) < 1e-4) return 'tied';
    return a < b ? `${aName} wins (lower error)` : `${bName} wins (lower error)`;
  };

  return (
    <div className="lr-insights-grid">
      {/* c) What happens if nothing is changed? */}
      <section className="lr-card">
        <h2 className="lr-card-title">What happens if nothing is changed?</h2>
        {!normalScenario ? (
          <p className="lr-help">
            {missing ? 'Run `make eval` in the backend to load multi-seed policy results.' : 'Loading policy results…'}
          </p>
        ) : (
          <>
            <p className="lr-help" style={{ marginTop: 0 }}>
              Average wait (minutes) across multiple seeds — <strong>lower is better</strong> (simulated scenario: {normalScenario.name}).
            </p>
            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={policyChart} margin={{ top: 8, right: 12, left: 0, bottom: 38 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" interval={0} angle={-20} textAnchor="end" tick={{ fontSize: 10 }} />
                  <YAxis unit="m" tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="waitMin" name="Avg wait (min)" fill="#095db3" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <details className="lr-details">
              <summary>Show details</summary>
              <div className="lr-table-wrap">
                <table className="lr-table">
                  <thead>
                    <tr>
                      <th>Policy</th>
                      <th>Mean wait</th>
                      <th>W/T/L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {normalScenario.policies.map((p) => (
                      <tr key={p.name}>
                        <th scope="row">{p.name}</th>
                        <td>{minutesLabel(p.mean)}</td>
                        <td>{p.wins}/{p.ties}/{p.losses}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </section>

      {/* e) How good is the demand forecast? */}
      <section className="lr-card">
        <h2 className="lr-card-title">How good is the demand forecast?</h2>
        {!cold || !hasForecastData ? (
          <p className="lr-help">
            {missing || (cold && !hasForecastData)
              ? 'Forecast holdout data is unavailable. Run `make eval` in the backend to generate it.'
              : 'Loading forecast accuracy…'}
          </p>
        ) : (
          <>
            <p className="lr-help" style={{ marginTop: 0 }}>
              Seen stops: <strong>{winner(seenRf?.mae_lambda, seenMa?.mae_lambda)}</strong>. Unseen stops:{' '}
              <strong>{winner(unseenRf?.mae_lambda, unseenMa?.mae_lambda)}</strong> (MAE, lower is better).
            </p>
            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={forecastChart} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="split" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="RF" name="Random Forest" fill="#095db3" isAnimationActive={false} />
                  <Bar dataKey="MA" name="Moving average" fill="#64748b" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <details className="lr-details">
              <summary>Show details</summary>
              <div className="lr-table-wrap">
                <table className="lr-table">
                  <thead>
                    <tr>
                      <th>Split</th>
                      <th>Model</th>
                      <th>MAE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cold.seen.map((m) => (
                      <tr key={'s-' + m.model}><td>Seen</td><td>{m.model}</td><td>{m.mae_lambda.toFixed(3)}</td></tr>
                    ))}
                    {cold.unseen.map((m) => (
                      <tr key={'u-' + m.model}><td>Unseen</td><td>{m.model}</td><td>{m.mae_lambda.toFixed(3)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </section>
    </div>
  );
}
