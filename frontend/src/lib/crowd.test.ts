import { describe,it,expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { DrillResponse,DrillResult,PatternSeries } from '../api/crowdTypes';
import { recommendFor,fastestFor,chartRows,bandFor,crowdSentence,metricValue } from './crowd';
import { remainingLabel,impactRowLabel } from './blocks';
import { heatColor,matrixMax,topDestinations } from './flow';
import { routeSeriesRows } from './series';
import { loadFraction,isNearFull } from './capacity';
import { crowdContract } from '../api/crowdContract.mjs';
const fixture=(name:string)=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../docs/mock/t9_'+name+'.json'),'utf8'));
const result=(buses:number,board:number,delivered:number):DrillResult=>({buses,board_clear_min:board,delivered_min:delivered,cleared:board>=0,mean_wait_s:0,max_wait_s:0,full_bus_events:0,still_waiting:0});
const results=[result(1,24.667,40),result(2,13.333,30),result(3,-1,-1)];
const series=(results:DrillResult[],pattern:PatternSeries['pattern']='short'):PatternSeries=>({results,pattern,recommended_buses:null,alight_by_stop:[]});
describe('crowd metrics',()=>{
  it.each([[15,2],[25,1],[10,null]])('boarding target %s',(target,k)=>expect(recommendFor(results,target!,'board')).toBe(k));
  it.each([[15,null],[35,2],[45,1]])('delivery target %s',(target,k)=>expect(recommendFor(results,target!,'delivered')).toBe(k));
  it('ignores uncleared results',()=>expect(recommendFor([results[2]],100,'board')).toBeNull());
  it('accepts empty input',()=>expect(recommendFor([],15,'board')).toBeNull());
  it.each(['board','delivered'] as const)('fastest %s',m=>expect(fastestFor(results,m)).toBe(results[1]));
  it('breaks ties by fleet size',()=>expect(fastestFor([result(3,5,6),result(1,5,8)],'board')?.buses).toBe(1));
  it('names the metric and both recommendations',()=>expect(crowdSentence(2,2,15,3,'board',results[1],25)).toContain('2 buses in the best case and 2 buses in the worst case'));
  it('describes an infeasible target',()=>expect(crowdSentence(null,null,10,3,'board',results[1],25)).toContain('Not possible with up to 3 buses; the fastest is 13.3 minutes with 2 buses'));
  it('joins ranges by fleet',()=>expect(bandFor([series([result(1,10,20),result(2,6,8)]),series([result(1,14,24),result(2,6,10)],'long')])).toEqual([{buses:1,min:10,max:14},{buses:2,min:6,max:6}]));
  it('leaves a gap',()=>expect(chartRows([series(results)],'board')[2].short).toBeNull());
  const drill:DrillResponse=fixture('drill');
  it('reproduces recorded recommendations',()=>{for(const p of drill.patterns)expect(recommendFor(p.results,30,'board')).toBe(p.recommended_buses)});
  it('shows the last recorded fleet',()=>{for(const p of drill.patterns)expect(chartRows([p],'delivered').at(-1)?.[p.pattern]).toBe(metricValue(p.results.at(-1)!,'delivered'))});
  it('has identical boarding and distinct delivery times in the real capture',()=>{
    expect(bandFor(drill.patterns).every(r=>r.min===r.max)).toBe(true);
    expect(bandFor(drill.patterns,'delivered').some(r=>r.min!==r.max)).toBe(true);
  });
});
describe('roads and telemetry',()=>{
  it.each([[480,450,'30 min remaining'],[null,400,'until cleared'],[480,480,'ended'],[480,500,'ended']] as const)('remaining %s %s',(u,n,t)=>expect(remainingLabel(u,n)).toBe(t));
  const impact={route:0,leg:0,old_time_s:100,new_time_s:160,delta_s:60,found:true,nodes_explored:3};
  it('shows signed detour',()=>expect(impactRowLabel(impact)).toBe('+1.0 min'));
  it('shows disconnected legs',()=>expect(impactRowLabel({...impact,found:false})).toBe('no detour'));
  it('clamps heat colours',()=>{expect(heatColor(7,5)).toBe(heatColor(5,5));expect(heatColor(-1,5)).toBe(heatColor(0,5))});
  it('darkens monotonically',()=>{const light=[0,1,2,3,4,5].map(i=>Number(heatColor(i,5).split(' ')[2].split('%')[0]));expect(light).toEqual([...light].sort((a,b)=>b-a));expect(light[0]).toBeGreaterThan(light[5])});
  it('finds matrix maximum',()=>expect(matrixMax([[0,5,0],[0,0,3],[2,0,0]])).toBe(5));
  it('orders destinations and caps at ten',()=>{const list=Array.from({length:13},(_,i)=>({stop:12-i,name:'',count:i<2?8:1}));expect(topDestinations(list,10).map(d=>d.stop)).toEqual([11,12,0,1,2,3,4,5,6,7])});
  it('merges asynchronous route slices in minutes',()=>{const pt=(t_min:number)=>({t_min,mean_wait_s:60,boarded:2});expect(routeSeriesRows([{route:0,points:[pt(390),pt(405)]},{route:1,points:[pt(405)]}])).toEqual([{t_min:390,r0:1,r1:null},{t_min:405,r0:1,r1:1}])});
  it.each([[54,60,.9,true],[53,60,53/60,false],[60,60,1,true],[10,0,0,false]] as const)('load %s/%s',(load,cap,fraction,near)=>{expect(loadFraction(load,cap)).toBe(fraction);expect(isNearFull(load,cap)).toBe(near)});
});
describe('strict T9 response contracts',()=>{
  it.each([
    ['stops','GET','stops','multiplier'],['drill','POST','drill','assumptions'],['near','GET','edges/near','edges'],
    ['block_create','POST','blocks','impact'],['blocks','GET','blocks','blocks'],['block_clear','POST','blocks/clear','scheduled_min'],
    ['crowd','POST','inject','time_s'],['ride','POST','sim/ride','ok'],['multiplier','POST','multiplier','ok'],
    ['od','GET','od','matrix'],['flow','GET','flow','destinations'],['series','GET','series','routes'],
  ])('validates %s and identifies a missing field',(file,method,endpoint,field)=>{
    const value=fixture(file);expect(crowdContract('/api/'+endpoint,method,value)).toEqual({ok:true});
    delete (file==='stops'?value.stops[0]:value)[field];
    expect(crowdContract('/api/'+endpoint,method,value)?.ok).toBe(false);
  });
});
