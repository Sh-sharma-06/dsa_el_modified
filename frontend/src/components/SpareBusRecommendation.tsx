import { useEffect, useState } from 'react';
import { postJson } from '../api/client';
import type { OptimizeResponse } from '../api/types';
import { useAppState } from '../state/AppState';
import './enhancements.css';

const DEFAULT_ETA_WINDOW_MIN = 10;

export function SpareBusRecommendation() {
  const {state, routes, config} = useAppState();
  const [windowMin, setWindowMin] = useState(DEFAULT_ETA_WINDOW_MIN);
  const spare = state?.buses.find(bus => bus.state === 'reserve' && bus.pending_route < 0);
  const queues = new Map(state?.queues.map(queue => [queue.stop, queue.waiting]));
  const capacity = spare?.capacity ?? config?.capacity ?? 60;
  const candidates = (routes?.routes ?? []).map(route => {
    const pickups = [...new Set(route.stops)].filter(stop => (queues.get(stop) ?? 0) > 0);
    const waiting = pickups.reduce((sum, stop) => sum + (queues.get(stop) ?? 0), 0);
    const seats = (state?.buses ?? []).filter(bus => bus.state === 'running' && bus.route === route.id)
      .reduce((sum,bus) => sum + Math.max(0,(bus.capacity ?? config?.capacity ?? 60)-bus.load),0);
    return {route, pickups, waiting, seats, gain: Math.min(capacity, Math.max(0, waiting-seats))};
  }).sort((a,b) => b.gain-a.gain);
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
  const timed = times?.key===key && times.values.size===targets.split(',').length;
  const eta = (row:typeof candidates[number]) => timed ? Math.min(...row.pickups.map(stop=>times!.values.get(stop) ?? Infinity)) : Infinity;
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
  const etaReady = busPairs.length === 0 || busEtas?.key === pairKey;
  const etaRows = candidates.map((row) => {
    const runningOnRoute = (state?.buses ?? []).filter(bus => bus.state === 'running' && bus.route === row.route.id);
    let nearbyBuses = 0;
    let nearbySeats = 0;
    for (const bus of runningOnRoute) {
      const from = bus.motion?.moving ? bus.motion.to_stop : bus.stop_idx;
      const moveRemainS = bus.motion?.moving ? Math.max(0, bus.motion.arrive_s - clockS) : 0;
      const bestTripS = row.pickups.reduce((best, to) => {
        if (from === to) return Math.min(best, moveRemainS);
        const legS = busEtas?.key === pairKey ? (busEtas.values.get(`${from}->${to}`) ?? Infinity) : Infinity;
        return Math.min(best, moveRemainS + legS);
      }, Infinity);
      if (bestTripS <= maxEtaS) {
        nearbyBuses += 1;
        nearbySeats += Math.max(0, (bus.capacity ?? config?.capacity ?? 60) - bus.load);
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

  return <section className="panel-card"><h2>Where should one extra bus go?</h2>
    {!state || !routes ? <p>Waiting for fleet and queue data.</p> : <>
      <p>{winners.length ? winners.map(row=>row.route.name).join(' / ')+' could pick up '+winners[0].gain+' extra passengers with one '+capacity+'-seat bus.' : 'Current free seats cover the reported queues.'}</p>
      <p>{spare ? 'Available reserve: Bus '+spare.id+'.' : 'No reserve bus available. This estimate assumes one spare bus.'}
      {leaders.length>1 && (Number.isFinite(fastest) ? ' Fastest traffic-adjusted trip to a waiting stop: '+(fastest/60).toFixed(1)+' min.' : ' Pickup gains are tied; a traffic-time comparison is unavailable or pending.')}</p>
      <table className="data-table"><thead><tr>{['Route','Waiting','Free seats on running buses','Extra pickups'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{candidates.map(({route,waiting,seats,gain})=><tr key={route.id}><th scope="row">{route.name}</th><td>{waiting}</td><td>{seats}</td><td>{gain}</td></tr>)}</tbody></table>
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
