import {allocateSeats} from './allocateSeats';
import {useEffect,useState} from 'react';
import type {LatLngTuple} from 'leaflet';
import {MapContainer,TileLayer,Polyline,CircleMarker,Tooltip} from 'react-leaflet';
import {useAppState} from '../state/AppState';

export interface DispatchPlan {
  budget:number;
  service:string;
  path:LatLngTuple[];
  stops:{name:string;index:number;waiting:number;urgent:boolean}[];
  closures:{point:LatLngTuple;label:string}[];
  minutes:number;
}

export function PlannedDispatch({plan,onClose}:{plan:DispatchPlan;onClose:()=>void}){
  const {state,connectionStatus}=useAppState();
  const [busIds,setBusIds]=useState<number[]>([]);
  const [progress,setProgress]=useState(0);
  const total=plan.stops.reduce((n,s)=>n+s.waiting,0);
  const reserves=state?.buses.filter(b=>b.state==='reserve' && b.pending_route<0)??[];
  useEffect(()=>{
    if(!busIds.length)return;
    const start=performance.now();
    const timer=setInterval(()=>{
      const fraction=Math.min(1,(performance.now()-start)/Math.max(1000,plan.minutes*1000));
      setProgress(fraction);
      if(fraction===1)clearInterval(timer);
    },100);
    return ()=>clearInterval(timer);
  },[busIds,plan]);
  const index=Math.floor(progress*(plan.path.length-1));
  const allocation=allocateSeats(plan.stops,busIds.length);
  const stops=plan.stops.map((stop,i)=>({...stop,boarded:index>=stop.index?allocation[i].board:0}));
  const boarded=stops.reduce((sum,s)=>sum+s.boarded,0);
  const count=Math.min(plan.budget,reserves.length,Math.ceil(total/60));
  return <section className="panel-card"><h2>{plan.service} · planned dispatch</h2>
    <p>{plan.stops[0].name} ? {plan.stops.at(-1)?.name} · {plan.minutes.toFixed(1)} estimated minutes</p>
    <p>{total-boarded} waiting · {boarded} boarded · {progress===1?boarded:0} delivered</p>
    {busIds.length ? <p>Assigned simulation buses {busIds.join(', ')} · {progress===1?'Arrived':'On route'}</p> :
    <button disabled={!count || connectionStatus==='disconnected'} onClick={()=>setBusIds(reserves.slice(0,count).map(b=>b.id))}>Dispatch {count} reserve buses in plan</button>}
    <button onClick={onClose}>Close plan and return to fleet</button>
    <MapContainer bounds={plan.path} style={{height:'48vh'}}><TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap contributors"/>
      <Polyline positions={plan.path}/>
      {plan.closures.map(c=><CircleMarker key={c.point.join(',')} center={c.point} pathOptions={{color:'red'}}><Tooltip>{c.label} closed</Tooltip></CircleMarker>)}
      {stops.map((s,i)=><CircleMarker key={i} center={plan.path[s.index]} radius={5}><Tooltip>{s.name} · {s.waiting-s.boarded} waiting</Tooltip></CircleMarker>)}
      {!!busIds.length && <CircleMarker center={plan.path[index]} radius={9} pathOptions={{color:'purple'}}><Tooltip permanent>{busIds.length} buses</Tooltip></CircleMarker>}
    </MapContainer>
    <table className="data-table"><thead><tr><th>Stop</th><th>Waiting</th><th>Boarded</th></tr></thead><tbody>{stops.map((s,i)=><tr key={i}><th>{s.name}</th><td>{s.waiting-s.boarded}</td><td>{s.boarded}</td></tr>)}</tbody></table>
  </section>;
}
