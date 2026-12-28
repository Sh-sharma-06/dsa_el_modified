import type { Destination } from '../api/crowdTypes';
export function heatColor(value:number,max:number) {
  const fraction=max>0?Math.max(0,Math.min(1,value/max)):0;
  return 'hsl(205 65% '+(96-65*fraction)+'%)';
}
export const matrixMax=(matrix:number[][])=>matrix.reduce((max,row)=>row.reduce((m,v)=>Math.max(m,v),max),0);
export const topDestinations=(list:Destination[],n:number)=>[...list].sort((a,b)=>b.count-a.count || a.stop-b.stop).slice(0,n);
