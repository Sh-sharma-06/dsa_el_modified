import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ApiError } from '../api/client';
import {
  getDecision,
  getMoves,
  getNowcast,
  getSettings,
  setSettings,
} from '../api/decisionClient';
import type { Decision, Move, Nowcast, Settings } from '../api/decisionTypes';
import {
  deltaLabel,
  improvementLabel,
  moveSentence,
  multiplierLabel,
  nowcastBarRows,
  outcomeLabel,
  replayGreedy,
} from '../lib/decision';
import { clockHHMM } from '../lib/format';
import { useAppState } from '../state/AppState';
import './aiDecisions.css';

export function DecisionCard({
  decision,
  policy,
}: {
  decision: Decision;
  policy: string;
}) {
  if (!decision.available)
    return (
      <section>
        <h2>Allocation decision</h2>
        <p>No decision yet</p>
      </section>
    );
  const d = decision,
    routes = [...d.routes].sort((a, b) => a.route - b.route);
  const replay = ['greedy_spec', 'greedy_queue', 'greedy_marginal'].includes(
    policy,
  )
    ? replayGreedy(
        policy,
        routes.map((r) => r.demand),
        routes.map((r) => r.cycle_s),
        routes.reduce((n, r) => n + r.buses_before, 0),
      )
    : null;
  return (
    <section>
      <h2>Allocation decision · {clockHHMM(d.time_min)}</h2>
      <p>
        <strong className="pill-tag">{outcomeLabel(d.outcome)}</strong>
      </p>
      <p>
        {d.moves} moves · Hysteresis {(d.hysteresis * 100).toFixed(1)}% ·{' '}
        {improvementLabel(d.improvement)}
      </p>
      <p>
        Expected wait (proxy): {d.proxy_cur.toFixed(1)} s →{' '}
        {d.proxy_new.toFixed(1)} s
      </p>
      <div className="ai-table">
        <table>
          <thead>
            <tr>
              {[
                'Route',
                'Demand / h',
                'Cycle (min)',
                'Before',
                'Target',
                'Change',
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {routes.map((r) => (
              <tr key={r.route}>
                <th scope="row">{r.name}</th>
                <td>{r.demand.toFixed(1)}</td>
                <td>{(r.cycle_s / 60).toFixed(1)}</td>
                <td>{r.buses_before}</td>
                <td>{r.target}</td>
                <td>{deltaLabel(r.buses_before, r.target)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {replay && (
        <>
          <h3>Why each bus went where</h3>
          {replay.counts.some((n, i) => n !== routes[i].target) && (
            <p role="alert">
              The replay differs from the server's targets (hysteresis, a
              pending move or a different rule)
            </p>
          )}
          <ol>
            {replay.picks.map((p) => (
              <li key={p.step}>
                R{routes[p.route].route + 1} · priority {p.priority.toFixed(1)}{' '}
                · {p.countAfter} buses
                {p.runnerUp && (
                  <>
                    {' '}
                    · runner-up R{routes[p.runnerUp.route].route + 1} (
                    {p.runnerUp.priority.toFixed(1)})
                  </>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
const moveKey = (m: Move) =>
  [m.time_min, m.bus, m.kind, m.from_route, m.to_route, m.entry_stop].join('/');
export function MoveReasons({
  moves,
  onPan,
}: {
  moves: Move[];
  onPan: (stop: number) => void;
}) {
  const [filter, setFilter] = useState('all'),
    [key, setKey] = useState('');
  const visible = moves.filter((m) => filter === 'all' || m.kind === filter);
  const selected = visible.find((m) => moveKey(m) === key);
  const route = (id: number) => (id < 0 ? 'Reserve' : `R${id + 1}`);
  return (
    <section>
      <h2>Move reasons</h2>
      <label>
        Move kind{' '}
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          {['all', 'controller', 'manual', 'anomaly'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      {visible.length === 0 ? (
        <p>No matching moves yet.</p>
      ) : (
        <div className="ai-table">
          <table>
            <thead>
              <tr>
                {[
                  'Time',
                  'Bus',
                  'Route change',
                  'Entry stop',
                  'Deadhead (min)',
                  'A* nodes',
                  'Kind',
                  'Status',
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((m) => (
                <tr
                  key={moveKey(m)}
                  aria-selected={selected === m}
                  onClick={() => {
                    setKey(moveKey(m));
                    if (m.entry_stop >= 0) onPan(m.entry_stop);
                  }}
                >
                  <td>{clockHHMM(m.time_min)}</td>
                  <td>
                    <button
                      type="button"
                      aria-label={`Explain bus ${m.bus} move at ${clockHHMM(m.time_min)}`}
                    >
                      {m.bus}
                    </button>
                  </td>
                  <td>
                    {route(m.from_route)} → {route(m.to_route)}
                  </td>
                  <td>{m.entry_stop_name || '—'}</td>
                  <td>{(m.deadhead_s / 60).toFixed(1)}</td>
                  <td>{m.astar_nodes}</td>
                  <td>
                    <span className="pill-tag">{m.kind}</span>
                  </td>
                  <td>{m.cancelled ? 'Cancelled' : 'Executed'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selected && <p aria-live="polite">{moveSentence(selected)}</p>}
    </section>
  );
}
export function NowcastPanel({
  data,
  settings,
  onSave,
}: {
  data: Nowcast;
  settings: Settings;
  onSave: (patch: Partial<Settings>) => Promise<void>;
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState('');
  async function change(patch: Partial<Settings>) {
    setPending(true);
    setError('');
    try {
      await onSave(patch);
    } catch (e) {
      setError(e instanceof ApiError ? `${e.code}: ${e.message}` : String(e));
    } finally {
      setPending(false);
    }
  }
  const bars = nowcastBarRows(data.stops, 15);
  return (
    <section>
      <h2>Demand nowcast &amp; deadhead routing</h2>
      <fieldset disabled={pending}>
        <label>
          <input
            type="checkbox"
            checked={settings.nowcast}
            onChange={(e) => void change({ nowcast: e.target.checked })}
          />{' '}
          Enable nowcast
        </label>
        <label>
          Deadhead routing{' '}
          <select
            value={settings.deadhead}
            onChange={(e) =>
              void change({ deadhead: e.target.value as Settings['deadhead'] })
            }
          >
            <option value="matrix">Travel-time matrix</option>
            <option value="astar">Live A*</option>
          </select>
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <p>
        The multiplier is actual arrivals divided by the forecast, smoothed over
        recent 15-minute windows. Greedy policies that use a predictor multiply
        their forecast by it. The anomaly detector ignores it on purpose.
      </p>
      {!data.enabled ? (
        <p>Nowcasting is off</p>
      ) : (
        <>
          <h3>Largest forecast deviations</h3>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={bars}>
              <XAxis dataKey="stop" />
              <YAxis />
              <Tooltip labelFormatter={(_, items) => items[0]?.payload?.name} />
              <ReferenceLine y={1} stroke="#64748b" />
              <Bar dataKey="multiplier" fill="#147a80" />
            </BarChart>
          </ResponsiveContainer>
          <div className="ai-table">
            <table>
              <thead>
                <tr>
                  <th>Stop</th>
                  <th>Multiplier</th>
                  <th>Alpha</th>
                  <th>Beta</th>
                </tr>
              </thead>
              <tbody>
                {data.stops.map((s) => (
                  <tr key={s.stop}>
                    <th scope="row">{s.name}</th>
                    <td>{multiplierLabel(s.multiplier)}</td>
                    <td>{s.alpha.toFixed(2)}</td>
                    <td>{s.beta.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
async function loadPanel() {
  const [decision, moves, nowcast, settings] = await Promise.all([
    getDecision(),
    getMoves(),
    getNowcast(),
    getSettings(),
  ]);
  return { decision, moves: moves.moves, nowcast, settings };
}
export function AiDecisions() {
  const { state, focusStop, setActiveTab } = useAppState();
  const [snapshot, setSnapshot] =
    useState<Awaited<ReturnType<typeof loadPanel>>>();
  const [error, setError] = useState(''),
    [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await loadPanel();
        if (active) {
          setSnapshot(next);
          setError('');
        }
      } catch (e) {
        if (active) setError(String(e));
      } finally {
        if (active) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [version]);
  async function save(patch: Partial<Settings>) {
    const settings = await setSettings(patch);
    setSnapshot(
      (old) => old && { ...old, settings: { ...old.settings, ...settings } },
    );
    setVersion((v) => v + 1);
  }
  return (
    <div className="ai-decisions">
      <nav aria-label="Related operations">
        <button onClick={() => setActiveTab('crowd')}>Adjust crowds</button>
        <button onClick={() => setActiveTab('controls')}>
          Reallocate buses
        </button>
        <button onClick={() => setActiveTab('roads')}>
          Manage road blocks
        </button>
      </nav>
      {error && <p role="alert">{error}</p>}
      {snapshot ? (
        <>
          <DecisionCard
            decision={snapshot.decision}
            policy={state?.policy ?? snapshot.settings.policy}
          />
          <MoveReasons moves={snapshot.moves} onPan={focusStop} />
          <NowcastPanel
            data={snapshot.nowcast}
            settings={snapshot.settings}
            onSave={save}
          />
        </>
      ) : (
        !error && <p>Loading AI decisions…</p>
      )}
    </div>
  );
}
