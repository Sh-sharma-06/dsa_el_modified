import { useEffect, useState } from 'react';
import { postJson } from '../api/client';
import type { OptimizeResponse } from '../api/types';
import { useAppState } from '../state/AppState';

export function SpareBusRecommendation() {
  const {state, routes, config} = useAppState();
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
  return <section className="panel-card"><h2>Where should one extra bus go?</h2>
    {!state || !routes ? <p>Waiting for fleet and queue data.</p> : <>
      <p>{winners.length ? winners.map(row=>row.route.name).join(' / ')+' could pick up '+winners[0].gain+' extra passengers with one '+capacity+'-seat bus.' : 'Current free seats cover the reported queues.'}</p>
      <p>{spare ? 'Available reserve: Bus '+spare.id+'.' : 'No reserve bus available. This estimate assumes one spare bus.'}
      {leaders.length>1 && (Number.isFinite(fastest) ? ' Fastest traffic-adjusted trip to a waiting stop: '+(fastest/60).toFixed(1)+' min.' : ' Pickup gains are tied; a traffic-time comparison is unavailable or pending.')}</p>
      <table className="data-table"><thead><tr>{['Route','Waiting','Free seats on running buses','Extra pickups'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{candidates.map(({route,waiting,seats,gain})=><tr key={route.id}><th scope="row">{route.name}</th><td>{waiting}</td><td>{seats}</td><td>{gain}</td></tr>)}</tbody></table>
    </>}
  </section>;
}
