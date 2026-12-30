import {useState} from 'react';

interface Path {service:string; stops:string[]}
interface Props {
  paths:Path[];
  eligible:{route:Path;people:number;busesRequired:number}[];
  crowd:Record<string,number>;
  budget:number;
}

function projectTrip(path:Path,crowd:Record<string,number>,buses:number,scenario:string){
  const loads=Array<number>(buses).fill(0);
  const seen=new Set<string>();
  return path.stops.map((name,index)=>{
    const terminal=index===path.stops.length-1;
    let waiting=terminal || seen.has(name)?0:crowd[name]??0;
    seen.add(name);
    let off=0,board=0;
    for(let bus=0;bus<buses;bus++){
      const leave=terminal?loads[bus]:scenario==='best'?Math.round(loads[bus]*0.8):Math.min(loads[bus],Number(scenario));
      const enter=Math.min(waiting,60-loads[bus]+leave);
      loads[bus]+=enter-leave;
      waiting-=enter;
      off+=leave;
      board+=enter;
    }
    return {name,off,board,waiting,onboard:loads.reduce((a,b)=>a+b,0)};
  });
}

export function RoutePathways({paths,eligible,crowd,budget}:Props){
  const [open,setOpen]=useState(false);
  const [scenario,setScenario]=useState('best');
  return <aside className="pathways">
    <button className="pathways-toggle" aria-expanded={open} aria-controls="pathways-panel" onClick={()=>setOpen(!open)}>Route pathways ({paths.length}) {open?'−':'+'}</button>
    {open && <section id="pathways-panel" aria-label="Route pathways">
      <h2>Route pathways</h2>
      <label>Drop-offs at each intermediate stop <select value={scenario} onChange={e=>setScenario(e.target.value)}>
        <option value="best">Best case · 80% get off</option><option value="1">Worst case · 1 gets off</option><option value="2">Worst case · 2 get off</option>
      </select></label>
      <p>Per bus, per stop. Seats are filled in travel order. Everyone gets off at the destination.</p>
      {!paths.length && <p>No direct paths for these terminals.</p>}
      {paths.map((path,index)=>{
        const plan=eligible.find(entry=>entry.route===path);
        const buses=Math.min(budget,plan?.busesRequired??0);
        const trip=projectTrip(path,crowd,buses,scenario);
        const carried=trip.reduce((n,stop)=>n+stop.board,0);
        const label=index<26?String.fromCharCode(65+index):String(index+1);
        return <article key={index}>
          <h3>Route {label} · {path.service}</h3>
          <p>{Math.max(0,path.stops.length-2)} intermediate stops · {plan ? buses+' buses assigned · '+carried+' people carried' : 'Unavailable under current road or traffic conditions'}</p>
          {plan && <small>{plan.busesRequired} buses to clear all queues if everyone rides to the destination.</small>}
          <ol aria-label={'Stops on route '+label}>{trip.map((s,i)=><li key={i}><div><strong>{s.name}</strong>
            {plan && <small>{s.board} board · {s.off} get off<br/>{s.onboard} onboard · {s.waiting} left waiting</small>}</div>
            {i<trip.length-1 && <span aria-hidden="true">→</span>}</li>)}</ol>
        </article>;
      })}
    </section>}
  </aside>;
}
