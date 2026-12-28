import peakCrowds from '../peakCrowds.json';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMapEvents, useMap } from 'react-leaflet';
import type { LatLngTuple } from 'leaflet';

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
  return <CircleMarker center={position} radius={9} pathOptions={{color:'white',fillColor:'#7721af',fillOpacity:1}}>
    <Tooltip permanent direction="top">{progress===1?'Bus arrived':'Simulated bus'}</Tooltip></CircleMarker>;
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
interface Closure {point:LatLngTuple; label:string; km:number}
function search(routes:Service[],crowd:Record<string,number>,blocks:Closure[], speeds:Map<string,number>){
  // Independent directed service paths: no undocumented mid-route transfers.
  // Lexicographic A*: maximize pickups first, minimize estimated driving time second.
  const open=routes.flatMap(route=>{
    const speed=speeds.get(samplePoint(route));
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
export default function BengaluruRoutes() {
  const [services,setServices]=useState<Service[]>([]);
  const [error,setError]=useState('');
  const [origin,setOrigin]=useState(''),[destination,setDestination]=useState('');
  const [manualCrowd,setCrowd]=useState<Record<string,number>>({});
  const [stop,setStop]=useState('');
  const [blocks,setBlocks]=useState<Closure[]>([]);
  const [points,setPoints]=useState<Record<string,LatLngTuple[]>>({});
  const [choosing,setChoosing]=useState(false);

  const [preview,setPreview]=useState<Service|null>(null);
  function reset(){setBlocks([]);setChoosing(false);setCrowd({});setStop('');setPreview(null);}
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
  const ranked=options.flatMap(route=>{
    const candidate=traffic && search([route],crowd,blocks,traffic.speeds);
    return candidate?[candidate]:[];
  }).sort((a,b)=>b.people-a.people || a.g-b.g);
  const best=ranked[0];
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
  function blockAt(point:LatLngTuple,label:string,km:number){
    if(blocks.length>=4)return;
    if(blocks.some(block=>dist(block.point,point)<=0.025)){
      setError('There is already a closure at this point.');return;
    }
    setBlocks([...blocks,{point,label,km}]);setError('');setChoosing(false);
  }
  return <main className="bmtc-view"><header><h1>Bengaluru crowd planner</h1></header>
  <div className="bmtc-grid"><aside><h2>Plan a trip</h2>
  <label>Starting terminal<select value={from??''} onChange={e=>{setOrigin(e.target.value);setDestination('');reset();}}>{origins.map(s=><option key={s}>{s}</option>)}</select></label>
  <label>Destination stop<select value={to??''} onChange={e=>{setDestination(e.target.value);reset();}}>{destinations.map(s=><option key={s}>{s}</option>)}</select></label>
  {error && <p role="alert">{error}</p>}
  <p role="status">{frame && (traffic ? (traffic.error ? 'Traffic coverage incomplete. '+traffic.error : 'TomTom traffic updated at '+traffic.time) : 'Checking live TomTom traffic…')}</p>
  <h3>Road closure</h3>

  <label>Block road between stops ({blocks.length}/4)<select disabled={blocks.length>=4} value="" onChange={e=>{
    if(!e.target.value||!reference)return;
    const s=sections[Number(e.target.value)],k=Math.floor((s.start+s.end-1)/2);
    const a=reference.path[k],b=reference.path[k+1];
    blockAt([(a[0]+b[0])/2,(a[1]+b[1])/2],s.label,s.km);
  }}><option value="">Choose a section of the route</option>{sections.map((s,i)=>
    <option key={i} value={i}>{s.label} · {s.km.toFixed(2)} km</option>)}</select></label>
  <p>Road cost is mapped distance. A closure excludes services passing within 25 m of its marker.</p>
  {blocks.length>0 && <ul>{blocks.map(b=><li key={b.point.join(',')}>{b.label} · {b.km.toFixed(2)} km{' '}
    <button aria-label={'Remove closure on '+b.label} onClick={()=>setBlocks(blocks.filter(other=>other!==b))}>Remove</button></li>)}</ul>}
  <button disabled={blocks.length>=4} onClick={()=>setChoosing(!choosing)}>{choosing?'Cancel road selection':'Select blocked road on map'}</button>
  {choosing && <p>Click a road on the blue path. Services passing within 25 m of that point are excluded.</p>}
  {blocks.length>0 && <button onClick={()=>{setBlocks([]);setError('');setChoosing(false);}}>Clear all closures</button>}
  <h3>Passenger demand</h3><label>Crowd source<select value={mode} onChange={e=>setMode(e.target.value)}><option value="manual">Manual crowd sliders</option><option value="scenario">Simulated crowd</option></select></label>
  {mode==="scenario" && <><label>Demand period<select value={period} onChange={e=>setPeriod(e.target.value)}><option value="morning">Morning office rush</option><option value="offpeak">Off-peak</option><option value="evening">Evening office rush</option></select></label><p>Simulated Wednesday queues using BMTC scheduled arrivals and synthetic training counts. Morning 7–10 am, off-peak noon–3 pm, evening 5–8 pm (IST).</p></>}<label>Pickup stops on nearby candidate services<select value={pickup??''} onChange={e=>setStop(e.target.value)}>{stops.map(s=><option key={s}>{s}</option>)}</select></label>
  <label>Waiting at this stop: {crowd[pickup]||0}<input disabled={mode!=="manual"} type="range" min="0" max="500" value={crowd[pickup]||0} onChange={e=>setCrowd({...crowd,[pickup]:+e.target.value})}/></label>
  {selected && result ? <section aria-live="polite"><h2>{selected.service}</h2>
  <strong>{result.people} passengers ? {Math.ceil(result.people/60)} buses</strong>
  <label>Compare or choose a path<select value={result===best?'':options.indexOf(selected)} onChange={e=>{setAlternative(e.target.value===''?null:options[Number(e.target.value)]);setPreview(null);}}>
    <option value="">Recommended · {best.route.service}</option>
    {ranked.slice(1).map(entry=><option key={options.indexOf(entry.route)} value={options.indexOf(entry.route)}>{entry.route.service} · {entry.people} people · {entry.g.toFixed(1)} min</option>)}
  </select></label>
  <p>Chosen path cost: {result.g.toFixed(1)} minutes over {selected.km.toFixed(2)} km, estimated from the TomTom midpoint speed of {traffic?.speeds.get(samplePoint(selected))} km/h.</p>
  <p>{result===best ? 'Recommended: this path serves the most waiting passengers, with the shortest estimated driving time among paths serving that many.' :
    result.people<best.people ? 'This path serves '+(best.people-result.people)+' fewer passengers than '+best.route.service+'. Crowd coverage has first priority.' :
    result.g>best.g ? 'Both paths serve the same crowd. This path takes an estimated '+(result.g-best.g).toFixed(1)+' minutes longer.' :
    'This path ties the recommended path on crowd coverage and estimated time.'}</p>
  {ranked.length===1 && <p>Only one published direct path qualifies for these terminals under the current closure and traffic conditions.</p>}
  <p>Each bus starts empty with 60 seats. All assigned passengers travel to {to}.</p>
  <p>{options.length} direct service path(s) considered. {missed.length
    ? 'Waiting outside the chosen path: '+missed.map(s=>s+' ('+crowd[s]+')').join(', ')+'. Serving these stops needs another service or a detour.'
    : 'This path covers all entered waiting passengers.'}</p>
  <button onClick={()=>{setPreview(preview===selected?null:selected);}}>{preview===selected?'End bus preview':'Simulate bus movement'}</button>
  <details><summary>Stops along selected path</summary><ol>{selected.stops.map((s,i)=><li key={i}>{s}</li>)}</ol></details></section> : frame && traffic && <p role="status">No direct service has confirmed moving traffic and a path clear of the selected closures.</p>}
  <p><a href="https://github.com/Vonter/bmtc-gtfs">BMTC service data</a> ? Crowds and closures are scenario inputs.</p></aside>
  <div className="bmtc-map"><MapContainer center={[12.97,77.59]} zoom={12} style={{height:'100%'}}><TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="Â© OpenStreetMap contributors"/>
  {frame && <Frame path={selected?.path??frame.path}/>}
  <MapClick onPick={p=>{if(choosing && reference){
    let nearest=1,best=Infinity;
    for(let i=1;i<reference.path.length;i++){const d=roadDistance(p,reference.path[i-1],reference.path[i]);if(d<best){best=d;nearest=i;}}
    if(best>0.15){setError('Click closer to the selected route, or use the road dropdown.');return;}
    setError('');
    const a=reference.path[nearest-1],b=reference.path[nearest];
    const [x,y]=xy(p),[ax,ay]=xy(a),[bx,by]=xy(b);
    const dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)));
    const section=sections.find(s=>s.start<nearest && nearest<=s.end);
    blockAt([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])],section?.label??'Mapped segment on '+reference.service,section?.km??dist(a,b));
  }}}/>
  {displayed.map(s=><CircleMarker key={s.name} center={s.position} radius={5} pathOptions={{color:'#933c00',fillOpacity:1}}>
    <Tooltip permanent direction="bottom"><strong>{s.name}</strong><br/>{crowd[s.name]||0} waiting (scenario)</Tooltip></CircleMarker>)}
  {blocks.map(b=><CircleMarker key={b.point.join(',')} center={b.point} radius={7} pathOptions={{color:'red',fillOpacity:1}}><Tooltip>{b.label} · {b.km.toFixed(2)} km</Tooltip></CircleMarker>)}
  {selected && <><Polyline positions={selected.path} pathOptions={{color:'#095db3',weight:6}}/>
  </>}{frame && <><CircleMarker center={(selected??frame).path[0]} radius={7} pathOptions={{color:'#075c39',fillOpacity:1}}><Tooltip permanent>Start</Tooltip></CircleMarker>
  <CircleMarker center={last((selected??frame).path)} radius={7} pathOptions={{color:'#94391c',fillOpacity:1}}><Tooltip permanent>Destination</Tooltip></CircleMarker></>}
  {selected && preview===selected && <BusPreview key={options.indexOf(selected)} path={selected.path} duration={result!.g*1000}/>}</MapContainer></div></div></main>;
}
