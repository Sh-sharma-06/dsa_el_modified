import { useEffect, useState } from 'react';
import { postJson } from '../api/client';
import type { OptimizeResponse } from '../api/types';
import { DEFAULT_BUS_CAPACITY } from '../lib/routeGraph';
import { useAppState } from '../state/AppState';
import './enhancements.css';
import '../layoutRedesign.css';

const DEFAULT_ETA_WINDOW_MIN = 10;
const MAX_WAIT_THRESHOLD_MIN = 20;

export function SpareBusRecommendation() {
  const {state, routes, config, metrics} = useAppState();
  const [windowMin, setWindowMin] = useState(DEFAULT_ETA_WINDOW_MIN);
  const [prioritizeMaxWait, setPrioritizeMaxWait] = useState(false);
  const spare = state?.buses.find(bus => bus.state === 'reserve' && bus.pending_route < 0);
  const queues = new Map(state?.queues.map(queue => [queue.stop, queue.waiting]));
  const maxWaitByRoute = new Map((metrics?.routes ?? []).map(r => [r.route, (r.max_wait_s ?? 0) / 60]));
  const capacity = spare?.capacity ?? config?.capacity ?? DEFAULT_BUS_CAPACITY;
  const candidates = (routes?.routes ?? []).map(route => {
    const pickups = [...new Set(route.stops)].filter(stop => (queues.get(stop) ?? 0) > 0);
    const waiting = pickups.reduce((sum, stop) => sum + (queues.get(stop) ?? 0), 0);
    const seats = (state?.buses ?? []).filter(bus => bus.state === 'running' && bus.route === route.id)
      .reduce((sum,bus) => sum + Math.max(0,(bus.capacity ?? config?.capacity ?? DEFAULT_BUS_CAPACITY)-bus.load),0);
    const maxWaitMin = maxWaitByRoute.get(route.id) ?? 0;
    const overMaxWait = waiting > 0 && maxWaitMin > MAX_WAIT_THRESHOLD_MIN;
    return {route, pickups, waiting, seats, maxWaitMin, overMaxWait, gain: Math.min(capacity, Math.max(0, waiting-seats))};
  }).sort((a,b) => {
    if (prioritizeMaxWait && a.overMaxWait !== b.overMaxWait) {
      return a.overMaxWait ? -1 : 1;
    }
    if (prioritizeMaxWait && a.overMaxWait && b.overMaxWait && Math.abs(a.maxWaitMin - b.maxWaitMin) > 0.05) {
      return b.maxWaitMin - a.maxWaitMin;
    }
    return b.gain - a.gain;
  });
  const anyOverMaxWait = candidates.some(row => row.overMaxWait);
  const leaders = candidates.filter(row => row.gain>0 && row.gain===candidates[0].gain);
  const targets = leaders.length>1 ? [...new Set(leaders.flatMap(row=>row.pickups))].sort((a,b)=>a-b).join(',') : '';
  const start = spare?.stop_idx ?? -1;
  const key = start+'|'+targets+'|'+(state?.geometry_version ?? 0)+'|'+Math.floor((state?.clock_min ?? 0)/5);
  const [times,setTimes] = useState<{key:string;values:Map<number,number>}|null>(null);
  useEffect(()=>{
    if(!targets || start<0)return;
    let active=true;
    async function load(){
      const values=new Map<number,number>();
      await Promise.all(targets.split(',').map(async value=>{
        const stop=Number(value);
        if(stop===start){values.set(stop,0);return;}
        try {
          const res=await postJson<OptimizeResponse>('/api/route/optimize',{from_stop:start,to_stop:stop,mode:'traffic',algo:'astar'});
          values.set(stop,res.astar?.found ? res.astar.time_s : Infinity);
        } catch { /* An incomplete comparison leaves the routes tied. */ }
      }));
      if(active)setTimes({key,values});
    }
    void load();
    return ()=>{active=false;};
  },[key,start,targets]);
  // Keep the previous times while new ones load, so the card does not flash back to a tie.
  const eta = (row:typeof candidates[number]) => times ? Math.min(...row.pickups.map(stop=>times.values.get(stop) ?? Infinity)) : Infinity;
  const fastest = Math.min(...leaders.map(eta));
  const winners = leaders.filter(row=>eta(row)===fastest);

  // Arrival-time-filtered spare-bus view (counts only running buses reachable within windowMin).
  const busPairs = (() => {
    const pairs = new Map<string, { from: number; to: number }>();
    const buses = state?.buses ?? [];
    for (const row of candidates) {
      if (!row.pickups.length) continue;
      for (const bus of buses) {
        if (bus.state !== 'running' || bus.route !== row.route.id) continue;
        const from = bus.motion?.moving ? bus.motion.to_stop : bus.stop_idx;
        if (from < 0) continue;
        for (const to of row.pickups) {
          if (from !== to) pairs.set(`${from}->${to}`, { from, to });
        }
      }
    }
    return [...pairs.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  })();
  const pairKey = busPairs.map(([k]) => k).join(',') + '|' + (state?.geometry_version ?? 0) + '|' + Math.floor((state?.clock_min ?? 0) / 5);
  const [busEtas, setBusEtas] = useState<{ key: string; values: Map<string, number> } | null>(null);
  useEffect(() => {
    if (!busPairs.length) return;
    let active = true;
    async function loadBusEtas() {
      const values = new Map<string, number>();
      await Promise.all(busPairs.map(async ([k, pair]) => {
        try {
          const res = await postJson<OptimizeResponse>('/api/route/optimize', {
            from_stop: pair.from,
            to_stop: pair.to,
            mode: 'traffic',
            algo: 'astar',
          });
          values.set(k, res.astar?.found ? res.astar.time_s : Infinity);
        } catch {
          values.set(k, Infinity);
        }
      }));
      if (active) setBusEtas({ key: pairKey, values });
    }
    void loadBusEtas();
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairKey]);

  const clockS = (state?.clock_min ?? 0) * 60;
  const maxEtaS = Math.max(1, windowMin) * 60;
  // Keep previous ETA results while refreshing so the UI does not flash dashes or "checking...".
  const etaHasData = busPairs.length === 0 || busEtas !== null;
  const etaReady = etaHasData;
  const etaRows = candidates.map((row) => {
    const runningOnRoute = (state?.buses ?? []).filter(bus => bus.state === 'running' && bus.route === row.route.id);
    let nearbyBuses = 0;
    let nearbySeats = 0;
    for (const bus of runningOnRoute) {
      const from = bus.motion?.moving ? bus.motion.to_stop : bus.stop_idx;
      const moveRemainS = bus.motion?.moving ? Math.max(0, bus.motion.arrive_s - clockS) : 0;
      const bestTripS = row.pickups.reduce((best, to) => {
        if (from === to) return Math.min(best, moveRemainS);
        const legS = busEtas?.values.get(`${from}->${to}`) ?? Infinity;
        return Math.min(best, moveRemainS + legS);
      }, Infinity);
      if (bestTripS <= maxEtaS) {
        nearbyBuses += 1;
        nearbySeats += Math.max(0, (bus.capacity ?? config?.capacity ?? DEFAULT_BUS_CAPACITY) - bus.load);
      }
    }
    return {
      route: row.route,
      waiting: row.waiting,
      nearbyBuses,
      nearbySeats,
      gain: Math.min(capacity, Math.max(0, row.waiting - nearbySeats)),
    };
  }).sort((a, b) => b.gain - a.gain);
  const etaBest = etaRows[0];

  const tightestSpare = candidates.length
    ? Math.min(...candidates.map((row) => row.seats - row.waiting))
    : 0;
  const needsExtraBus = winners.length > 0;

  const totalWaiting = candidates.reduce((sum, row) => sum + row.waiting, 0);
  const totalSeats = candidates.reduce((sum, row) => sum + row.seats, 0);
  const totalEtaSeats = etaRows.reduce((sum, row) => sum + row.nearbySeats, 0);

  return <section className="lr-card" aria-label="Spare bus recommendation">
    <h2 className="lr-card-title">Do we need an extra bus?</h2>
    {!state || !routes ? (
      <div className="lr-hero lr-hero--neutral" role="status">
        <div className="lr-hero-eyebrow">Spare bus check</div>
        <h2>Waiting for backend…</h2>
        <p>Waiting for fleet and queue data from the simulation server.</p>
      </div>
    ) : <>
      <div className={`lr-hero ${needsExtraBus ? 'lr-hero--blue' : 'lr-hero--green'}`} style={{ marginBottom: '0.75rem' }}>
        <div className="lr-hero-eyebrow">{needsExtraBus ? 'Yes — extra bus needed' : 'No extra bus needed'}</div>
        <h2>
          {needsExtraBus
            ? `Yes — send 1 extra bus to ${winners.map((row) => row.route.name).join(' / ')}`
            : `No extra bus needed: ${totalWaiting} waiting, ${totalSeats} free seats`}
        </h2>
        <p>{needsExtraBus ? winners.map(row=>row.route.name).join(' / ')+' could pick up '+winners[0].gain+' extra passengers with one '+capacity+'-seat bus.' : 'Current free seats cover the reported queues.'}</p>
        <p style={{ fontSize: '0.78rem', opacity: 0.92 }}>
          Arrival-time check: {etaReady ? `only ${totalEtaSeats} free seats arrive within ${windowMin} minutes` : 'checking arrival times…'}.
          {' '}{spare ? 'Available reserve: Bus '+spare.id+'.' : 'No reserve bus available. This estimate assumes one spare bus.'}
          {leaders.length>1 && (Number.isFinite(fastest) ? ' Fastest traffic-adjusted trip to a waiting stop: '+(fastest/60).toFixed(1)+' min.' : ' Pickup gains are tied; a traffic-time comparison is unavailable or pending.')}
        </p>
      </div>

      {/* Visual per-route bar: waiting vs free seats, shortfall in red */}
      <div className="lr-bars" style={{ marginBottom: '0.6rem' }}>
        {candidates.map((row) => {
          const scale = Math.max(1, row.waiting, row.seats);
          const shortfall = Math.max(0, row.waiting - row.seats);
          const waitPct = Math.round((row.waiting / scale) * 100);
          const seatPct = Math.round((row.seats / scale) * 100);
          const shortPct = Math.round((shortfall / scale) * 100);
          return (
            <div key={row.route.id} className="lr-bar-row">
              <div className="lr-bar-head">
                <strong>{row.route.name}</strong>
                <span>
                  {row.waiting} wait · {row.seats} seats
                  {shortfall > 0 && <span style={{ color: '#dc2626', fontWeight: 700 }}> (−{shortfall} short)</span>}
                </span>
              </div>
              <div className="lr-bar-track" style={{ display: 'flex' }}>
                <div className="lr-bar-fill lr-bar-fill--best" style={{ width: `${Math.min(waitPct, seatPct)}%` }} />
                {shortfall > 0 && <div className="lr-bar-fill lr-bar-fill--red" style={{ width: `${shortPct}%` }} />}
              </div>
            </div>
          );
        })}
      </div>

      <div className="spare-eta-controls" style={{ marginBottom: '0.45rem' }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={prioritizeMaxWait}
            onChange={(e) => setPrioritizeMaxWait(e.target.checked)}
          />
          Prioritise stops waiting over {MAX_WAIT_THRESHOLD_MIN} min
        </label>
      </div>
      {prioritizeMaxWait && !anyOverMaxWait && (
        <p className="lr-help" role="status">
          No routes currently exceed the {MAX_WAIT_THRESHOLD_MIN}-minute wait threshold (simulated metrics).
        </p>
      )}

      <details className="lr-details" open>
        <summary>Show details</summary>
        <div className="lr-table-wrap" style={{ marginTop: '0.4rem' }}>
          <table className="data-table"><thead><tr>{['Route','Waiting','Free seats on running buses','Extra pickups'].map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{candidates.map(({route,waiting,seats,gain})=><tr key={route.id}><th scope="row">{route.name}</th><td>{waiting}</td><td>{seats}</td><td>{gain}</td></tr>)}</tbody></table>
        </div>
        <div className="lr-table-wrap" style={{ marginTop: '0.5rem' }}>
          <table className="lr-table" aria-label="Route spare-seat status">
            <thead>
              <tr>
                <th>Route</th>
                <th>Spare seats</th>
                <th>Max wait</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((row) => {
                const spareSeats = row.seats - row.waiting;
                const isTightest = spareSeats === tightestSpare;
                const statusClass = row.overMaxWait && prioritizeMaxWait
                  ? 'lr-status--tight'
                  : row.gain > 0
                    ? 'lr-status--short'
                    : isTightest
                      ? 'lr-status--tight'
                      : 'lr-status--ok';
                const statusText = row.overMaxWait && prioritizeMaxWait
                  ? `Over ${MAX_WAIT_THRESHOLD_MIN}m`
                  : row.gain > 0
                    ? 'Needs bus'
                    : isTightest
                      ? 'Fewest to spare'
                      : 'Covered';
                return (
                  <tr key={row.route.id} className={isTightest || (prioritizeMaxWait && row.overMaxWait) ? 'lr-row-tight' : undefined}>
                    <th scope="row">{row.route.name}</th>
                    <td>{spareSeats}</td>
                    <td>{row.maxWaitMin > 0 ? `${row.maxWaitMin.toFixed(1)} min` : '—'}</td>
                    <td><span className={`lr-status ${statusClass}`}>{statusText}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
      <div className="spare-eta-section" data-testid="spare-eta-view">
        <h3>By arrival time (reachable buses only)</h3>
        <div className="spare-eta-controls">
          <label htmlFor="spare-eta-window">Count running buses arriving within</label>
          <input
            id="spare-eta-window"
            type="number"
            min={1}
            max={120}
            value={windowMin}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (Number.isFinite(next)) setWindowMin(Math.min(120, Math.max(1, Math.round(next))));
            }}
          />
          <span>minutes</span>
        </div>
        <p className="spare-eta-note">
          {!etaReady
            ? 'Checking traffic-adjusted bus arrival times…'
            : etaBest && etaBest.gain > 0
              ? `${etaBest.route.name} could pick up ${etaBest.gain} extra passengers considering only buses arriving within ${windowMin} min.`
              : `Free seats on buses arriving within ${windowMin} min cover the reported queues.`}
        </p>
        <table className="data-table" aria-label={`Spare bus advice within ${windowMin} minutes`}>
          <thead>
            <tr>
              <th>Route</th>
              <th>Waiting</th>
              <th>Buses within {windowMin} min</th>
              <th>Free seats within {windowMin} min</th>
              <th>Extra pickups</th>
            </tr>
          </thead>
          <tbody>
            {etaRows.map(({ route, waiting, nearbyBuses, nearbySeats, gain }) => (
              <tr key={route.id}>
                <th scope="row">{route.name}</th>
                <td>{waiting}</td>
                <td>{etaReady ? nearbyBuses : '…'}</td>
                <td>{etaReady ? nearbySeats : '…'}</td>
                <td>{etaReady ? gain : '…'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>}
  </section>;
}
