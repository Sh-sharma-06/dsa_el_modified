import { useState } from 'react';
import { postJson } from '../api/client';
import type { BusState, OptimizeAlgoResult, OptimizeResponse } from '../api/types';
import { useAppState } from '../state/AppState';

interface Option {
  via: number | null;
  served: number;
  path: OptimizeAlgoResult;
}

export function assignment(buses: BusState[], route: number, requested: number) {
  const counts = new Map<number,number>();
  for (const bus of buses.filter(b=>b.state==='running'||b.state==='deadhead')) {
    const target = bus.pending_route === -2 ? bus.route : bus.pending_route;
    counts.set(target,(counts.get(target) ?? 0)+1);
  }
  const needed = Math.max(0,requested-(counts.get(route) ?? 0));
  const donors: number[] = [];
  for (const bus of [...buses].sort((a,b)=>a.load-b.load || a.id-b.id)) {
    if (donors.length===needed) break;
    const count = counts.get(bus.route) ?? 0;
    if (bus.route!==route && bus.route>=0 && bus.state==='running' && bus.pending_route===-2 && count>1) {
      donors.push(bus.id);
      counts.set(bus.route,count-1);
    }
  }
  return {needed,donors};
}

function Planner() {
  const {stops,state,config,selectedStopIdx,focusStop,setOptimizedPath,pollStateNow}=useAppState();
  const [origin,setOrigin]=useState(selectedStopIdx ?? stops[0]?.idx);
  const start=stops.find(s=>s.idx===origin) ?? stops[0];
  const tour=stops.filter(s=>s.route===start?.route).sort((a,b)=>a.pos-b.pos);
  const [dest,setDest]=useState<number>();
  const end=tour.find(s=>s.idx===dest && s.idx!==start?.idx) ?? tour.find(s=>s.idx!==start?.idx);
  const [crowd,setCrowd]=useState(100),[fleet,setFleet]=useState(1);
  const [options,setOptions]=useState<Option[]>([]),[chosen,setChosen]=useState(0);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const seats=config?.capacity ?? state?.buses.find(b=>b.capacity)?.capacity;
  const waiting=(id:number)=>state?.queues.find(q=>q.stop===id)?.waiting ?? 0;
  const name=(id:number)=>stops.find(s=>s.idx===id)?.name ?? String(id);
  function clear(){setOptions([]);setOptimizedPath(null);setMessage('');}
  async function action(fn:()=>Promise<void>){
    setBusy(true);setMessage('');
    try{await fn();}catch(e){setMessage(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  async function inject(){
    if(!start||!end)return;
    clear();
    const ride=(end.pos-start.pos+tour.length)%tour.length;
    const result=await postJson<{count:number}>('/api/inject',{stop:start.idx,count:crowd,ride});
    setMessage(`Added ${result.count} people at ${start.name} for ${end.name}.`);
    await pollStateNow();
  }
  async function plan(){
    if(!start||!end||!seats)return;
    clear();
    const leg=async(from:number,to:number)=>(await postJson<OptimizeResponse>('/api/route/optimize',{
      from_stop:from,to_stop:to,mode:'traffic',algo:'astar'
    })).astar;
    const results:Option[]=[];
    const direct=await leg(start.idx,end.idx);
    if(direct?.found)results.push({via:null,served:Math.min(fleet*seats,waiting(start.idx)),path:direct});
    const distance=(pos:number)=>(pos-start.pos+tour.length)%tour.length;
    for(const stop of tour.filter(s=>distance(s.pos)>0 && distance(s.pos)<distance(end.pos) && waiting(s.idx)>0)){
      const first=await leg(start.idx,stop.idx);
      if(!first?.found)continue;
      const last=await leg(stop.idx,end.idx);
      if(!last?.found)continue;
      results.push({via:stop.idx,served:Math.min(fleet*seats,waiting(start.idx)+waiting(stop.idx)),path:{
        found:true,time_s:first.time_s+last.time_s,length_m:first.length_m+last.length_m,
        time_static_s:first.time_static_s+last.time_static_s,time_traffic_s:first.time_traffic_s+last.time_traffic_s,
        nodes_explored:first.nodes_explored+last.nodes_explored,path:[...first.path,...last.path.slice(1)]
      }});
    }
    results.sort((a,b)=>b.served-a.served||a.path.time_s-b.path.time_s||a.path.length_m-b.path.length_m);
    setOptions(results);setChosen(0);
    if(results.length){focusStop(start.idx);setOptimizedPath({mode:'traffic',astar:results[0].path});}
    else setMessage('No reachable path under the current road conditions.');
  }
  async function allocate(){
    if(!state||!start)return;
    const {needed,donors}=assignment(state.buses,start.route,fleet);
    if(donors.length<needed){setMessage('Insufficient movable buses while keeping one on each donor route.');return;}
    let sent=0;
    try{
      for(const bus of donors){await postJson('/api/allocate',{manual_move:{bus,to_route:start.route}});sent++;}
      setMessage(sent?`Requested ${sent} transfers to R${start.route+1}. They execute at eligible arrivals.`:'The route already has the requested fleet.');
    }catch(e){setMessage(`${sent} transfers accepted before the request failed: ${String(e)}`);}
    finally{await pollStateNow();}
  }
  return <fieldset disabled={busy} className="planner-fields">
    <label>Pickup stop<select value={start?.idx??''} onChange={e=>{setOrigin(+e.target.value);setDest(undefined);clear();focusStop(+e.target.value);}}>
      {stops.map(s=><option key={s.idx} value={s.idx}>{s.name}</option>)}</select></label>
    <label>Destination on this route<select value={end?.idx??''} onChange={e=>{setDest(+e.target.value);clear();}}>
      {tour.filter(s=>s!==start).map(s=><option key={s.idx} value={s.idx}>{s.name}</option>)}</select></label>
    <label>People to add: {crowd}<input type="range" min="1" max="500" value={crowd} onChange={e=>setCrowd(+e.target.value)}/></label>
    <button disabled={!end||state?.finished} onClick={()=>void action(inject)}>Add people to live queue</button>
    <label>Target buses on route<input type="number" min="1" max={state?.buses.length??1} value={fleet} onChange={e=>{setFleet(Math.max(1,Math.min(state?.buses.length??1,Math.floor(+e.target.value))));clear();}}/></label>
    <p>{start?waiting(start.idx):0} waiting at pickup · {seats?`${fleet*seats} seats per trip (${seats}/bus)`:'Waiting for fleet capacity'}</p>
    <button disabled={!end||!seats} onClick={()=>void action(plan)}>Compare A* paths</button>
    {options.length>0 && <><p>Ranked by people within reach, then traffic travel time. Estimates assume empty buses and count waiting passengers at each pickup. Existing riders may have other destinations.</p>
    <table><thead><tr>{['Path','Time cost','Length','People','Nodes'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{options.map((o,i)=><tr key={o.via??'direct'}><td><button aria-pressed={chosen===i} onClick={()=>{setChosen(i);setOptimizedPath({mode:'traffic',astar:o.path});}}>{i===0?'Best · ':''}{o.via===null?'Direct':'Via '+name(o.via)}</button></td><td>{(o.path.time_s/60).toFixed(1)} min</td><td>{(o.path.length_m/1000).toFixed(2)} km</td><td>{o.served}</td><td>{o.path.nodes_explored}</td></tr>)}</tbody></table>
    <p>The green line previews the selected path. Bus transfers serve the existing route timetable.</p>
    <button onClick={()=>void action(allocate)}>Allocate buses to R{(start?.route??0)+1}</button></>}
    <p role="status">{busy?'Working…':message}</p>
  </fieldset>;
}
export function CrowdPlanner(){
  const [open,setOpen]=useState(false);
  return <aside className="crowd-planner"><button aria-expanded={open} onClick={()=>setOpen(!open)}>Crowd &amp; path planner {open?'−':'+'}</button>{open&&<Planner/>}</aside>;
}
