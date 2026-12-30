import {RoutePathways} from './RoutePathways';
import {allocateSeats} from './allocateSeats';
import type {DispatchPlan} from './PlannedDispatch';
import peakCrowds from '../peakCrowds.json';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleMarker, Marker, MapContainer, Polyline, TileLayer, Tooltip, useMapEvents, useMap } from 'react-leaflet';
import { divIcon, type LatLngTuple } from 'leaflet';

interface Service {service:string; stops:string[]; path:LatLngTuple[]; km:number}
const last = <T,>(values:T[]) => values[values.length-1];
function Frame({path}:{path:LatLngTuple[]}) {
  const map=useMap();
  useEffect(()=>{map.fitBounds(path,{padding:[30,30],maxZoom:16});},[map,path]);
  return null;
}
// Local tangent-plane distances in kilometres. The straight-line heuristic
// uses the same metric as the edge cost and cannot overestimate a polyline.
function xy(p:LatLngTuple):LatLngTuple {return [p[0]*111.2,p[1]*108.35];}
function dist(a:LatLngTuple,b:LatLngTuple){const x=xy(a),y=xy(b);return Math.hypot(x[0]-y[0],x[1]-y[1]);}
function roadDistance(p:LatLngTuple,a:LatLngTuple,b:LatLngTuple){
  const [x,y]=xy(p),[ax,ay]=xy(a),[bx,by]=xy(b);
  const dx=bx-ax,dy=by-ay;
  const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(x-ax-t*dx,y-ay-t*dy);
}
function MapClick({onPick}:{onPick:(p:LatLngTuple)=>void}){
  useMapEvents({click:e=>onPick([e.latlng.lat,e.latlng.lng])});return null;
}
const previewBusIcon=divIcon({
  className:'preview-bus-marker',
  html:'<span aria-hidden="true">&#x1F68C;</span>',
  iconSize:[36,36],iconAnchor:[18,18],
});
function BusPreview({path,duration=20000}:{path:LatLngTuple[];duration?:number}) {
  const lengths=useMemo(()=>{
    const values=[0];
    for(let i=1;i<path.length;i++)values.push(values[i-1]+dist(path[i-1],path[i]));
    return values;
  },[path]);
  const [progress,setProgress]=useState(0);
  const completed=useRef(0);
  useEffect(()=>{
    let previous=performance.now();
    const timer=window.setInterval(()=>{
      const now=performance.now();
      const fraction=Math.min(1,completed.current+(now-previous)/Math.max(1,duration));
      previous=now;completed.current=fraction;
      setProgress(fraction);
      if(fraction===1)window.clearInterval(timer);
    },80);
    return ()=>window.clearInterval(timer);
  },[duration]);
  const travelled=progress*last(lengths);
  const i=lengths.findIndex(length=>length>travelled);
  let position=last(path);
  if(i>0){
    const a=path[i-1],b=path[i],t=(travelled-lengths[i-1])/(lengths[i]-lengths[i-1]);
    position=[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])];
  }
  return <Marker position={position} icon={previewBusIcon} zIndexOffset={1500} title="Simulated bus">
    <Tooltip permanent direction="top" offset={[0,-17]}>
      {progress===1?'Bus arrived':Math.round(progress*100)+'% of route'}
    </Tooltip>
  </Marker>;;
}
function samplePoint(route:Service){
  const [lat,lon]=route.path[Math.floor(route.path.length/2)];
  return lat.toFixed(6)+','+lon.toFixed(6);
}
function useTraffic(pointsKey:string){
  const [snapshot,setSnapshot]=useState<{key:string;speeds:Map<string,number>;error:string;time:string}|null>(null);
  useEffect(()=>{
    if(!pointsKey)return;
    const controller=new AbortController();
    let timer:number;
    async function refresh(){
      const speeds=new Map<string,number>();
      let error='';
      await Promise.all(pointsKey.split('|').map(async point=>{
        try{
          const response=await fetch('/local/traffic-flow?point='+point,{cache:'no-store',signal:controller.signal});
          const data=await response.json();
          if(!response.ok)throw Error(data.error || 'Traffic lookup failed.');
          if(!Number.isFinite(data.speed)||data.speed<0)throw Error('No usable traffic reading.');
          speeds.set(point,data.closed?0:data.speed);
        }catch(e){error=e instanceof Error?e.message:'Traffic unavailable.';}
      }));
      if(!controller.signal.aborted){
        setSnapshot({key:pointsKey,speeds,error,time:new Date().toLocaleTimeString()});
        timer=window.setTimeout(refresh,60000);
      }
    }
    void refresh();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[pointsKey]);
  return snapshot?.key===pointsKey?snapshot:null;
}
// Used only when there is no live reading; the page says so on screen.
const ASSUMED_KMH=20;
const HEAVY_KMH=15;
interface Closure {point:LatLngTuple; label:string; km:number}
function search(routes:Service[],crowd:Record<string,number>,blocks:Closure[], speeds:Map<string,number>){
  // Independent directed service paths: no undocumented mid-route transfers.
  // Lexicographic A*: maximize pickups first, minimize estimated driving time second.
  const open=routes.flatMap(route=>{
    const speed=speeds.get(samplePoint(route))??ASSUMED_KMH;
    if(!speed)return [];
    const minutesPerKm=60/speed;
    return [{route,minutesPerKm,i:0,g:0,f:dist(route.path[0],last(route.path))*minutesPerKm,
    people:[...new Set(route.stops.slice(0,-1))].reduce((n,s)=>n+(crowd[s]||0),0)}];});
  while(open.length){
    open.sort((a,b)=>b.people-a.people||a.f-b.f);
    const node=open.shift()!;
    const path=node.route.path;
    if(node.i===path.length-1)return node;
    const a=path[node.i],b=path[node.i+1];
    if(blocks.some(block=>roadDistance(block.point,a,b)<=0.025))continue;
    const g=node.g+dist(a,b)*node.minutesPerKm;
    open.push({...node,i:node.i+1,g,f:g+dist(b,last(path))*node.minutesPerKm});
  }
  return null;
}

const PRES_CSS = `
.bmtc-pres {
  background: #eaf4f8;
  color: #032946;
  min-height: 100vh;
  padding: 24px 28px 40px;
  font-size: 15px;
  line-height: 1.55;
  box-sizing: border-box;
}
.bmtc-pres *, .bmtc-pres *::before, .bmtc-pres *::after {
  box-sizing: border-box;
}
.bmtc-pres__container {
  max-width: 1480px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.bmtc-pres__header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-end;
  gap: 12px;
}
.bmtc-pres__header h1 {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #032946;
}
.bmtc-pres__subtitle {
  margin: 4px 0 0;
  font-size: 15px;
  color: #285872;
}
.bmtc-pres__card {
  background: #ffffff;
  border: 1px solid #a7d5e4;
  border-radius: 12px;
  padding: 20px 22px;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
}
.bmtc-pres__banner {
  border-radius: 12px;
  padding: 20px 24px;
  border: 1px solid #a7d5e4;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.bmtc-pres__banner--clear {
  background: #d8edf4;
  border-color: #83bcd2;
  color: #034b79;
}
.bmtc-pres__banner--alert {
  background: #fef2f2;
  border-color: #fecaca;
  color: #7f1d1d;
}
.bmtc-pres__banner--better {
  background: #e4f2f7;
  border-color: #83bcd2;
  color: #044e81;
}
.bmtc-pres__banner-text {
  font-size: 21px;
  font-weight: 700;
  line-height: 1.35;
}
.bmtc-pres__banner-meta {
  font-size: 14px;
  font-weight: 500;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid rgba(15, 23, 42, 0.1);
  color: #063957;
}
.bmtc-pres__kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 20px;
}
.bmtc-pres__kpi-label {
  font-size: 13px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #32627b;
  margin-bottom: 6px;
}
.bmtc-pres__kpi-value {
  font-size: 30px;
  font-weight: 700;
  color: #032946;
  line-height: 1.15;
}
.bmtc-pres__kpi-sub {
  margin-top: 6px;
  font-size: 14px;
  color: #285872;
}
.bmtc-pres__workspace {
  display: grid;
  grid-template-columns: 370px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}
.bmtc-pres__controls {
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.bmtc-pres__controls h2 {
  margin: 0 0 14px;
  font-size: 18px;
  font-weight: 700;
  color: #032946;
  border-bottom: 1px solid #dfedf3;
  padding-bottom: 10px;
}
.bmtc-pres__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
  font-size: 15px;
  font-weight: 500;
  color: #063957;
}
.bmtc-pres__field:last-child {
  margin-bottom: 0;
}
.bmtc-pres__field select,
.bmtc-pres__field input[type="range"] {
  width: 100%;
  font-size: 15px;
}
.bmtc-pres__field select {
  padding: 9px 12px;
  border: 1px solid #83bcd2;
  border-radius: 8px;
  background: #ffffff;
  color: #032946;
}
.bmtc-pres__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 9px 14px;
  border-radius: 8px;
  border: 1px solid #83bcd2;
  background: #ffffff;
  color: #032946;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.bmtc-pres__btn:hover:not(:disabled) {
  background: #f2f8fb;
  border-color: #94a3b8;
}
.bmtc-pres__btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.bmtc-pres__btn--primary {
  background: #034673;
  border-color: #034673;
  color: #ffffff;
}
.bmtc-pres__btn--primary:hover:not(:disabled) {
  background: #1e40af;
}
.bmtc-pres__btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 8px;
}
.bmtc-pres__hint {
  margin: 8px 0 0;
  font-size: 14px;
  color: #285872;
}
.bmtc-pres__alert {
  margin: 10px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b;
  font-size: 14px;
  font-weight: 500;
}
.bmtc-pres__closures {
  list-style: none;
  padding: 0;
  margin: 12px 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bmtc-pres__closures li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  background: #f2f8fb;
  border: 1px solid #a7d5e4;
  border-radius: 8px;
  font-size: 14px;
}
.bmtc-pres__map-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.bmtc-pres__legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 22px;
  padding: 12px 16px;
  background: #f2f8fb;
  border: 1px solid #a7d5e4;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 600;
  color: #063957;
}
.bmtc-pres__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.bmtc-pres__swatch-line {
  display: inline-block;
  width: 24px;
  height: 5px;
  border-radius: 3px;
}
.bmtc-pres__swatch-dashed {
  display: inline-block;
  width: 24px;
  height: 0;
  border-top: 3px dashed #32627b;
}
.bmtc-pres__swatch-dot {
  display: inline-block;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #dc2626;
}
.bmtc-pres__map-frame {
  height: 620px;
  min-height: 600px;
  width: 100%;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid #83bcd2;
}
.bmtc-pres__map-frame .leaflet-tile-pane {
  filter: saturate(0.55) brightness(1.04) contrast(0.94);
}
.bmtc-pres__table-card h2 {
  margin: 0 0 8px;
  font-size: 20px;
  font-weight: 700;
  color: #032946;
}
.bmtc-pres__table-card p {
  margin: 0 0 16px;
  color: #285872;
  font-size: 15px;
}
.bmtc-pres__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 15px;
}
.bmtc-pres__table th {
  text-align: left;
  padding: 12px 14px;
  border-bottom: 2px solid #a7d5e4;
  color: #285872;
  font-size: 13px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.bmtc-pres__table td {
  padding: 12px 14px;
  border-bottom: 1px solid #dfedf3;
  color: #032946;
}
.bmtc-pres__table tr.is-chosen {
  background: #e4f2f7;
  font-weight: 700;
}
.bmtc-pres__pill {
  display: inline-block;
  margin-left: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
}
.bmtc-pres__pill--yours {
  background: #dbeafe;
  color: #1e40af;
}
.bmtc-pres__pill--best {
  background: #dcfce7;
  color: #166534;
}
@media (max-width: 1080px) {
  .bmtc-pres__kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .bmtc-pres__workspace {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 640px) {
  .bmtc-pres__kpis {
    grid-template-columns: 1fr;
  }
}
`;

export default function BengaluruRoutes({onApply}:{onApply:(plan:DispatchPlan)=>void}) {
  const [services,setServices]=useState<Service[]>([]);
  const [error,setError]=useState('');
  const [origin,setOrigin]=useState(''),[destination,setDestination]=useState('');
  const [manualCrowd,setCrowd]=useState<Record<string,number>>({});
  const [stop,setStop]=useState('');
  const [blocks,setBlocks]=useState<Closure[]>([]);
  const [points,setPoints]=useState<Record<string,LatLngTuple[]>>({});
  const [choosing,setChoosing]=useState(false);

  const [preview,setPreview]=useState<Service|null>(null);
  function reset(){setBlocks([]);setChoosing(false);setCrowd({});setAges({});setStop('');setPreview(null);}
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/bmtc-stop-points.json',{signal:controller.signal}).then(r=>r.json()).then(setPoints)
      .catch(e=>{if(!controller.signal.aborted)setError(String(e));});
    fetch('/bmtc-services.json',{signal:controller.signal}).then(async r=>{
      if(!r.ok)throw Error('Could not load Bengaluru services');
      const data:Service[]=await r.json();
      if(!data.length)throw Error('No published services available');
      setServices(data);
    }).catch(e=>{if(!controller.signal.aborted)setError(String(e));});
    return ()=>controller.abort();
  },[]);
  const origins=[...new Set(services.map(s=>s.stops[0]))].sort();
  const from=origin || services[0]?.stops[0];
  const available=useMemo(()=>services.filter(s=>s.stops[0]===from),[services,from]);
  const destinations=[...new Set(available.flatMap(s=>s.stops.slice(1)))].filter(name=>name!==from).sort();
  const to=destination || last(available[0]?.stops??[]);
  const options=useMemo(()=>available.flatMap(route=>{
    if(last(route.stops)===to)return [route];
    const stopIndex=route.stops.indexOf(to,1);
    if(stopIndex<1)return [];
    let closest=Infinity,end=0;
    for(const point of points[to]??[])for(let i=1;i<route.path.length;i++){
      const distance=dist(point,route.path[i]);
      if(distance<closest){closest=distance;end=i;}
    }
    if(closest>0.45)return [];
    const path=route.path.slice(0,end+1);
    const km=path.reduce((sum,p,i)=>i?sum+dist(path[i-1],p):0,0);
    return [{...route,stops:route.stops.slice(0,stopIndex+1),path,km}];
  }).sort((a,b)=>a.km-b.km || a.service.localeCompare(b.service)),[available,to,points]);
  const traffic=useTraffic([...new Set(options.map(samplePoint))].sort().join('|'));
  const [alternative,setAlternative]=useState<Service|null>(null);
  const [mode,setMode]=useState("manual");
  const [period,setPeriod]=useState("morning");
  const crowd:Record<string,number>=mode==="manual"?manualCrowd:peakCrowds[period as keyof typeof peakCrowds];
  const [budget,setBudget]=useState(2);
  const [protect,setProtect]=useState(false);
  const [threshold,setThreshold]=useState(20);
  const [ages,setAges]=useState<Record<string,number>>({});
  const ranked=options.flatMap(route=>{
    const candidate=search([route],crowd,blocks,traffic?.speeds??new Map<string,number>());
    if(!candidate)return [];
    const rows=allocateSeats([...new Set(route.stops.slice(0,-1))].map(name=>({
      name,waiting:crowd[name]??0,urgent:protect && (ages[name]??0)>=threshold
    })),budget);
    const urgent=rows.reduce((sum,r)=>sum+(r.urgent?r.board:0),0);
    return [{...candidate,rows,urgent,demand:candidate.people,busesRequired:Math.ceil(candidate.people/60),people:rows.reduce((sum,r)=>sum+r.board,0)}];
  }).sort((a,b)=>b.urgent-a.urgent || b.people-a.people || a.g-b.g);
  const best=ranked[0];
  const coverageBest=[...ranked].sort((a,b)=>b.people-a.people||a.g-b.g)[0];
  const result=ranked.find(entry=>entry.route===alternative)??best;
  const selected=result?.route;
  const stops=[...new Set(options.flatMap(r=>r.stops.slice(0,-1)))].filter(s=>s!==to).sort();
  const missed=stops.filter(name=>crowd[name]>0 && !selected?.stops.includes(name));
  const pickup=stops.includes(stop)?stop:from;
  const frame=options[0];
  const reference=selected??frame;
  const anchors=(()=>{
    if(!reference)return [];
    let first=0;
    return reference.stops.map((name,i)=>{
      let best=Infinity,index=first,position:LatLngTuple|undefined;
      for(const point of points[name]??[]){
        for(let k=first;k<reference.path.length;k++){
          const d=dist(point,reference.path[k]);
          if(d<best){best=d;index=k;position=point;}
        }
      }
      if(i===0){index=0;position=reference.path[0];}
      if(i===reference.stops.length-1){index=reference.path.length-1;position=last(reference.path);}
      if(position && (best<0.45 || i===0 || i===reference.stops.length-1))first=index;
      else position=undefined;
      return {name,index,position};
    });
  })();
  const displayed=Array.from(new Set([pickup,...stops.filter(s=>crowd[s]>0)])).flatMap(name=>{
    const anchor=anchors.find(a=>a.name===name && a.position);
    const alternatives=options.filter(r=>r.stops.includes(name));
    const position=anchor?.position ?? (points[name]??[]).reduce<{d:number;p?:LatLngTuple}>((best,p)=>{
      let d=Infinity;for(const r of alternatives)for(const q of r.path)d=Math.min(d,dist(p,q));
      return d<best.d?{d,p}:best;
    },{d:Infinity}).p;
    return position?[{name,position}]:[];
  });
  const sections=anchors.flatMap((end,i)=>{
    const start=anchors[i-1];
    if(!reference || !start?.position || !end.position || start.index>=end.index)return [];
    let km=0;
    for(let k=start.index+1;k<=end.index;k++)km+=dist(reference.path[k-1],reference.path[k]);
    return [{start:start.index,end:end.index,label:start.name+' → '+end.name,km}];
  });
  const liveSpeed=(route:Service)=>traffic?.speeds.get(samplePoint(route));
  const heavy=(route:Service)=>{const v=liveSpeed(route);return v!==undefined && v<HEAVY_KMH;};
  const better=result && best && result!==best && (best.urgent>result.urgent || best.people>result.people || best.g<result.g) ? best : undefined;
  const headline=!selected ? 'No direct path is open for this trip.'
    : better ? 'A better path exists: '+better.route.service+' (green).'
    : heavy(selected) ? 'Heavy traffic on your path (red).'
    : blocks.length ? 'Road closed. Showing the best open path, '+selected.service+'.'
    : selected.service+' is the best path for this trip.';
  function blockAt(point:LatLngTuple,label:string,km:number){
    if(blocks.length>=4)return;
    if(blocks.some(block=>dist(block.point,point)<=0.025)){
      setError('There is already a closure at this point.');return;
    }
    setBlocks([...blocks,{point,label,km}]);setError('');setChoosing(false);
  }

  const bannerTone = !selected || (selected && heavy(selected)) || blocks.length > 0
    ? 'bmtc-pres__banner--alert'
    : better
      ? 'bmtc-pres__banner--better'
      : 'bmtc-pres__banner--clear';

  const trafficStatus = frame
    ? traffic
      ? traffic.error
        ? `No full live traffic · assuming ${ASSUMED_KMH} km/h`
        : `TomTom traffic updated at ${traffic.time}`
      : 'Checking live TomTom traffic…'
    : 'Loading BMTC routes…';

  const timeSavedMin = better && result && result.g > better.g
    ? result.g - better.g
    : null;

  return (
    <main className="bmtc-pres">
      <style>{PRES_CSS}</style>
      <RoutePathways paths={options} eligible={ranked} crowd={crowd} budget={budget}/>
      <div className="bmtc-pres__container">
        <header className="bmtc-pres__header">
          <div>
            <h1>Bengaluru crowd planner</h1>
            <p className="bmtc-pres__subtitle">
              A* route comparison with live TomTom traffic, road closures, and stop demand
            </p>
          </div>
          <span className="bmtc-pres__banner-meta" role="status">
            {trafficStatus}
          </span>
        </header>

        <section
          role="status"
          aria-live="polite"
          className={`bmtc-pres__banner ${bannerTone}`}
        >
          <div className="bmtc-pres__banner-text">{headline}</div>
          {selected && (
            <span className="bmtc-pres__banner-meta">
              {from} → {to}
            </span>
          )}
        </section>

        <section className="bmtc-pres__kpis" aria-label="Route summary metrics">
          <div className="bmtc-pres__card">
            <div className="bmtc-pres__kpi-label">A* path cost</div>
            <div className="bmtc-pres__kpi-value">
              {result ? `${result.g.toFixed(1)} min` : '—'}
            </div>
            <div className="bmtc-pres__kpi-sub">
              {selected
                ? liveSpeed(selected) === undefined
                  ? `Assumed ${ASSUMED_KMH} km/h (no live reading)`
                  : `TomTom midpoint speed: ${liveSpeed(selected)} km/h`
                : 'No open path'}
            </div>
          </div>

          <div className="bmtc-pres__card">
            <div className="bmtc-pres__kpi-label">Distance</div>
            <div className="bmtc-pres__kpi-value">
              {selected ? `${selected.km.toFixed(2)} km` : '—'}
            </div>
            <div className="bmtc-pres__kpi-sub">
              {selected
                ? `${selected.service} · ${selected.stops.length} stops`
                : 'Select terminals'}
            </div>
          </div>

          <div className="bmtc-pres__card">
            <div className="bmtc-pres__kpi-label">Passengers served</div>
            <div className="bmtc-pres__kpi-value">
              {result ? result.people : '—'}
            </div>
            <div className="bmtc-pres__kpi-sub">
              {result
                ? `${result.busesRequired} bus(es) to clear this route`
                : 'No active selection'}
            </div>
          </div>

          <div className="bmtc-pres__card">
            <div className="bmtc-pres__kpi-label">
              {timeSavedMin !== null ? 'Time saved by better path' : 'Paths compared'}
            </div>
            <div className="bmtc-pres__kpi-value">
              {timeSavedMin !== null
                ? `${timeSavedMin.toFixed(1)} min`
                : ranked.length}
            </div>
            <div className="bmtc-pres__kpi-sub">
              {better
                ? `Better: ${better.route.service} (${better.people} pax)`
                : `${options.length} direct service(s) for trip`}
            </div>
          </div>
        </section>

        <div className="bmtc-pres__workspace">
          <aside className="bmtc-pres__controls" aria-label="Planner controls">
            <section className="bmtc-pres__card">
              <h2>Trip</h2>
              <label className="bmtc-pres__field">
                Starting terminal
                <select
                  value={from ?? ''}
                  onChange={e => {
                    setOrigin(e.target.value);
                    setDestination('');
                    reset();
                  }}
                >
                  {origins.map(s => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>

              <label className="bmtc-pres__field">
                Destination stop
                <select
                  value={to ?? ''}
                  onChange={e => {
                    setDestination(e.target.value);
                    reset();
                  }}
                >
                  {destinations.map(s => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>

              <fieldset className="dispatch-settings">
                <legend>Fleet budget &amp; wait priority</legend>
                <label className="bmtc-pres__field">
                  <span>Buses available <strong>{budget}</strong></span>
                  <input type="range" min="0" max="36" value={budget} onChange={e=>setBudget(Number(e.target.value))}/>
                </label>
                <small>{budget*60} seats available for this trip</small>
                <label className="dispatch-toggle"><input type="checkbox" checked={protect} onChange={e=>setProtect(e.target.checked)}/> Prioritize long waits</label>
                {protect && <>
                  <label className="bmtc-pres__field">Maximum wait · {threshold} min
                    <input type="range" min="1" max="120" value={threshold} onChange={e=>setThreshold(Number(e.target.value))}/>
                  </label>
                  <label className="bmtc-pres__field">Pickup stop
                    <select value={pickup??''} onChange={e=>setStop(e.target.value)}>{stops.map(name=><option key={name}>{name}</option>)}</select>
                  </label>
                  <label className="bmtc-pres__field">Time already waiting · {ages[pickup]??0} min
                    <input type="range" min="0" max="120" value={ages[pickup]??0} onChange={e=>setAges({...ages,[pickup]:Number(e.target.value)})}/>
                  </label>
                </>}
              </fieldset>
              {selected && result ? (
                <>
                  <label className="bmtc-pres__field">
                    Compare or choose a path
                    <select
                      value={result === best ? '' : options.indexOf(selected)}
                      onChange={e => {
                        setAlternative(
                          e.target.value === '' ? null : options[Number(e.target.value)],
                        );
                        setPreview(null);
                      }}
                    >
                      <option value="">Recommended · {best.route.service}</option>
                      {ranked.slice(1).map(entry => (
                        <option
                          key={options.indexOf(entry.route)}
                          value={options.indexOf(entry.route)}
                        >
                          {entry.route.service} · {entry.people} people · {entry.g.toFixed(1)} min
                        </option>
                      ))}
                    </select>
                  </label>

                  <p className="bmtc-pres__hint">
                    {result === best
                      ? (protect?'Recommended for overdue pickups first, then total pickups and driving time.':'Recommended for total pickups within budget, then driving time.')
                      : result.urgent < best.urgent ? 'This route serves fewer overdue passengers.' : result.people < best.people
                        ? `Serves ${best.people - result.people} fewer passengers than ${best.route.service}. Crowd coverage has first priority.`
                        : result.g > best.g
                          ? `Serves the same crowd, but takes ${(result.g - best.g).toFixed(1)} min longer.`
                          : 'Ties the recommended path on crowd coverage and estimated time.'}
                  </p>

                  {protect && <p>{result.urgent} overdue passengers can board. Prioritizing long waits changes total pickups by {best.people-coverageBest.people} on the recommended route.</p>}
                  <section className="dispatch-forecast" aria-label="Pickup forecast">
                    <h3>Pickup forecast</h3><p>{result.demand} waiting across pickup stops · {result.busesRequired} buses required at 60 seats each. This assumes one trip per empty bus and all riders staying aboard until the destination.</p>
                    <div className="dispatch-totals"><span><b>{result.people}</b> can board</span><span><b>{result.demand-result.people}</b> left on this route</span></div>
                    {result.demand>0 ? <details><summary>View stop breakdown</summary>
                      <table className="data-table"><thead><tr><th>Stop</th><th>Waiting</th><th>Board</th><th>Left</th></tr></thead>
                        <tbody>{result.rows.filter(row=>row.waiting>0).map(row=><tr key={row.name}><th scope="row">{row.name}{row.urgent && <small>Overdue</small>}</th><td>{row.waiting}</td><td>{row.board}</td><td className={row.left?'dispatch-shortfall':''}>{row.left}</td></tr>)}</tbody>
                      </table>
                    </details> : <p>Add passengers under Passenger demand to see stop pickups.</p>}
                  </section>
                  {ranked.length === 1 && (
                    <p className="bmtc-pres__hint">
                      Only one published direct path qualifies under current closures and traffic.
                    </p>
                  )}

                  <p className="bmtc-pres__hint">
                    {missed.length
                      ? `Waiting outside chosen path: ${missed.map(s => `${s} (${crowd[s]})`).join(', ')}.`
                      : 'Covers all entered waiting passengers along this trip.'}
                  </p>

                  <div className="bmtc-pres__btn-row">
                    <button
                      type="button"
                      className="bmtc-pres__btn bmtc-pres__btn--primary"
                      onClick={() => {setPreview(preview === selected ? null : selected); if(preview!==selected)document.querySelector('.bmtc-pres__map-card')?.scrollIntoView({block:'center'});}}
                    >
                      {preview === selected ? 'End bus preview' : 'Show bus moving on map'}
                    </button>
                    <button className="bmtc-pres__btn" onClick={()=>{
                      const seen=new Set<string>();
                      const pickups=anchors.map((a,i)=>{
                        const waiting=seen.has(a.name)||i===anchors.length-1?0:crowd[a.name]??0;
                        seen.add(a.name);
                        return {name:a.name,index:a.index,waiting,urgent:protect && (ages[a.name]??0)>=threshold};
                      });
                      onApply({service:selected.service,path:selected.path,stops:pickups,closures:blocks,minutes:result.g,budget});
                    }}>Apply this plan to fleet</button>
                  </div>

                  <section aria-label="Stop sequence" className="stop-sequence">
                    <h3>Stops along {selected.service}</h3>
                    <ol tabIndex={0} aria-label="Stops in travel order">
                      {selected.stops.map((name,i)=>(
                        <li key={i}>
                          <span className="stop-node">{i===0 && <small>Start</small>}{i===selected.stops.length-1 && <small>Destination</small>}{name}</span>
                          {i<selected.stops.length-1 && <span className="stop-link" aria-hidden="true">&rarr;</span>}
                        </li>
                      ))}
                    </ol>
                  </section>
                </>
              ) : (
                frame && (
                  <p className="bmtc-pres__alert" role="status">
                    No direct path is clear of the selected closures.
                  </p>
                )
              )}

              {error && (
                <p className="bmtc-pres__alert" role="alert">
                  {error}
                </p>
              )}
            </section>

            <section className="bmtc-pres__card">
              <h2>Road closure</h2>
              <label className="bmtc-pres__field">
                Block road between stops ({blocks.length}/4)
                <select
                  disabled={blocks.length >= 4}
                  value=""
                  onChange={e => {
                    if (!e.target.value || !reference) return;
                    const s = sections[Number(e.target.value)];
                    const k = Math.floor((s.start + s.end - 1) / 2);
                    const a = reference.path[k];
                    const b = reference.path[k + 1];
                    blockAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], s.label, s.km);
                  }}
                >
                  <option value="">Choose a section of the route</option>
                  {sections.map((s, i) => (
                    <option key={i} value={i}>
                      {s.label} · {s.km.toFixed(2)} km
                    </option>
                  ))}
                </select>
              </label>

              <p className="bmtc-pres__hint">
                Road cost is mapped distance. A closure excludes services passing within 25 m of its marker.
              </p>

              {blocks.length > 0 && (
                <ul className="bmtc-pres__closures">
                  {blocks.map(b => (
                    <li key={b.point.join(',')}>
                      <span>
                        {b.label} · {b.km.toFixed(2)} km
                      </span>
                      <button
                        type="button"
                        className="bmtc-pres__btn"
                        aria-label={'Remove closure on ' + b.label}
                        onClick={() => setBlocks(blocks.filter(other => other !== b))}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="bmtc-pres__btn-row">
                <button
                  type="button"
                  className="bmtc-pres__btn"
                  disabled={blocks.length >= 4}
                  onClick={() => setChoosing(!choosing)}
                >
                  {choosing ? 'Cancel road selection' : 'Select blocked road on map'}
                </button>
                {blocks.length > 0 && (
                  <button
                    type="button"
                    className="bmtc-pres__btn"
                    onClick={() => {
                      setBlocks([]);
                      setError('');
                      setChoosing(false);
                    }}
                  >
                    Clear all closures
                  </button>
                )}
              </div>

              {choosing && (
                <p className="bmtc-pres__hint">
                  Click a road on the blue path. Services passing within 25 m of that point are excluded.
                </p>
              )}
            </section>

            <section className="bmtc-pres__card">
              <h2>Passenger demand</h2>
              <label className="bmtc-pres__field">
                Crowd source
                <select value={mode} onChange={e => setMode(e.target.value)}>
                  <option value="manual">Manual crowd sliders</option>
                  <option value="scenario">Simulated crowd</option>
                </select>
              </label>

              {mode === 'scenario' && (
                <>
                  <label className="bmtc-pres__field">
                    Demand period
                    <select value={period} onChange={e => setPeriod(e.target.value)}>
                      <option value="morning">Morning office rush</option>
                      <option value="offpeak">Off-peak</option>
                      <option value="evening">Evening office rush</option>
                    </select>
                  </label>
                  <p className="bmtc-pres__hint">
                    Simulated Wednesday queues using BMTC scheduled arrivals and synthetic training counts. Morning 7–10 am, off-peak noon–3 pm, evening 5–8 pm (IST).
                  </p>
                </>
              )}

              <label className="bmtc-pres__field">
                Pickup stops on nearby candidate services
                <select value={pickup ?? ''} onChange={e => setStop(e.target.value)}>
                  {stops.map(s => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>

              <label className="bmtc-pres__field">
                Waiting at {pickup || 'stop'}: {crowd[pickup] || 0}
                <input
                  disabled={mode !== 'manual'}
                  type="range"
                  min="0"
                  max="500"
                  value={crowd[pickup] || 0}
                  onChange={e => setCrowd({ ...crowd, [pickup]: +e.target.value })}
                />
              </label>

              <p className="bmtc-pres__hint">
                <a href="https://github.com/Vonter/bmtc-gtfs">BMTC service data</a> · Crowds and closures are scenario inputs.
              </p>
            </section>
          </aside>

          <section className="bmtc-pres__card bmtc-pres__map-card" aria-label="Route map">
            <div className="bmtc-pres__legend" aria-label="Map legend">
              <span className="bmtc-pres__legend-item">
                <i className="bmtc-pres__swatch-line" style={{ background: '#1d4ed8' }} />
                My path (blue solid)
              </span>
              <span className="bmtc-pres__legend-item">
                <i className="bmtc-pres__swatch-line" style={{ background: '#15803d' }} />
                Better path (green solid)
              </span>
              <span className="bmtc-pres__legend-item">
                <i className="bmtc-pres__swatch-line" style={{ background: '#dc2626' }} />
                <i className="bmtc-pres__swatch-dot" />
                Heavy traffic (&lt; {HEAVY_KMH} km/h) / passengers left waiting
              </span>
              <span className="bmtc-pres__legend-item">
                <i className="bmtc-pres__swatch-dashed" />
                Other candidate paths (grey dashed)
              </span>
            </div>

            <div className="bmtc-pres__map-frame">
              <MapContainer center={[12.97, 77.59]} zoom={12} style={{ height: '100%', width: '100%' }}>
                <TileLayer
                  url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                  attribution="© OpenStreetMap contributors"
                />
                {ranked
                  .filter(e => e !== result && e !== better)
                  .map(e => (
                    <Polyline
                      key={options.indexOf(e.route)}
                      positions={e.route.path}
                      pathOptions={{ color: '#64748b', weight: 4, dashArray: '8 8', opacity: 0.8 }}
                    >
                      <Tooltip sticky>{e.route.service}</Tooltip>
                    </Polyline>
                  ))}
                {better && (
                  <>
                    <Polyline
                      positions={better.route.path}
                      pathOptions={{ color: '#ffffff', weight: 14, opacity: 0.95 }}
                      interactive={false}
                    />
                    <Polyline
                      positions={better.route.path}
                      pathOptions={{ color: '#15803d', weight: 9, opacity: 0.92 }}
                    >
                      <Tooltip sticky>
                        Better: {better.route.service} · cost {better.g.toFixed(1)} min
                      </Tooltip>
                    </Polyline>
                  </>
                )}
                {frame && <Frame path={selected?.path ?? frame.path} />}
                <MapClick
                  onPick={p => {
                    if (choosing && reference) {
                      let nearest = 1;
                      let bestDist = Infinity;
                      for (let i = 1; i < reference.path.length; i++) {
                        const d = roadDistance(p, reference.path[i - 1], reference.path[i]);
                        if (d < bestDist) {
                          bestDist = d;
                          nearest = i;
                        }
                      }
                      if (bestDist > 0.15) {
                        setError('Click closer to the selected route, or use the road dropdown.');
                        return;
                      }
                      setError('');
                      const a = reference.path[nearest - 1];
                      const b = reference.path[nearest];
                      const [x, y] = xy(p);
                      const [ax, ay] = xy(a);
                      const [bx, by] = xy(b);
                      const dx = bx - ax;
                      const dy = by - ay;
                      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
                      const section = sections.find(s => s.start < nearest && nearest <= s.end);
                      blockAt(
                        [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
                        section?.label ?? 'Mapped segment on ' + reference.service,
                        section?.km ?? dist(a, b),
                      );
                    }
                  }}
                />
                {displayed.map(s => (
                  <CircleMarker
                    key={s.name}
                    center={s.position}
                    radius={6}
                    pathOptions={{
                      color: '#ffffff',
                      weight: 2,
                      fillColor: result?.rows.some(r=>r.name===s.name && r.left>0) ? '#dc2626' : '#933c00',
                      fillOpacity: 1,
                    }}
                  >
                    <Tooltip permanent direction="bottom">
                      <strong>{s.name}</strong>
                      <br />
                      {crowd[s.name] || 0} waiting · {result?.rows.find(r=>r.name===s.name)?.left ?? (crowd[s.name]||0)} left after pickup{protect && (ages[s.name]??0)>=threshold && crowd[s.name]>0 ? ' · overdue' : ''}
                    </Tooltip>
                  </CircleMarker>
                ))}
                {blocks.map(b => (
                  <CircleMarker
                    key={b.point.join(',')}
                    center={b.point}
                    radius={8}
                    pathOptions={{
                      color: '#ffffff',
                      weight: 2,
                      fillColor: '#dc2626',
                      fillOpacity: 1,
                    }}
                  >
                    <Tooltip>
                      {b.label} · {b.km.toFixed(2)} km
                    </Tooltip>
                  </CircleMarker>
                ))}
                {selected && (
                  <>
                    <Polyline
                      key={(heavy(selected) ? 'heavy' : 'clear') + '-outline'}
                      positions={selected.path}
                      pathOptions={{ color: '#ffffff', weight: 10, opacity: 0.95 }}
                      interactive={false}
                    />
                    <Polyline
                      key={heavy(selected) ? 'heavy' : 'clear'}
                      positions={selected.path}
                      pathOptions={{
                        color: heavy(selected) ? '#dc2626' : '#1d4ed8',
                        weight: 6,
                        opacity: 0.98,
                      }}
                    >
                      <Tooltip sticky>
                        Your path: {selected.service} · cost {result!.g.toFixed(1)} min
                      </Tooltip>
                    </Polyline>
                  </>
                )}
                {frame && (
                  <>
                    <CircleMarker
                      center={(selected ?? frame).path[0]}
                      radius={8}
                      pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#075c39', fillOpacity: 1 }}
                    >
                      <Tooltip permanent>Start</Tooltip>
                    </CircleMarker>
                    <CircleMarker
                      center={last((selected ?? frame).path)}
                      radius={8}
                      pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#94391c', fillOpacity: 1 }}
                    >
                      <Tooltip permanent>Destination</Tooltip>
                    </CircleMarker>
                  </>
                )}
                {selected && preview === selected && (
                  <BusPreview key={options.indexOf(selected)} path={selected.path} duration={result!.g * 1000} />
                )}
              </MapContainer>
            </div>
          </section>
        </div>

        {ranked.length > 0 && (
          <section className="bmtc-pres__card bmtc-pres__table-card" aria-label="A* path cost table">
            <h2>A* path cost comparison</h2>
            <p>
              <code>f(n) = g(n) + h(n)</code>: <code>g</code> is the estimated driving time so far,{' '}
              <code>h</code> is the straight-line time still to go. At the destination <code>h = 0</code>, so{' '}
              <code>f</code> equals the path cost. More waiting passengers ranks first, then lower cost.
            </p>
            <div style={{ overflowX: 'auto' }}>
              <table className="bmtc-pres__table">
                <thead>
                  <tr>
                    <th>Path</th>
                    <th>Cost (min)</th>
                    <th>Start estimate h (min)</th>
                    <th>Distance (km)</th>
                    <th>Waiting across stops</th>
                    <th>Buses to clear queue</th>
                    <th>Can board with budget</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map(e => (
                    <tr
                      key={options.indexOf(e.route)}
                      className={e === result ? 'is-chosen' : undefined}
                    >
                      <td>
                        {e.route.service}
                        {e === result && (
                          <span className="bmtc-pres__pill bmtc-pres__pill--yours">Your path</span>
                        )}
                        {e === best && (
                          <span className="bmtc-pres__pill bmtc-pres__pill--best">Recommended</span>
                        )}
                      </td>
                      <td>{e.g.toFixed(1)}</td>
                      <td>{(dist(e.route.path[0], last(e.route.path)) * e.minutesPerKm).toFixed(1)}</td>
                      <td>{e.route.km.toFixed(2)}</td>
                      <td>{e.demand}</td>
                      <td>{e.busesRequired}</td>
                      <td>{e.people}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
