import type { Impact, Reason } from '../api/crowdTypes';
export const reasonLabel=(reason:Reason)=>({flood:'Flood',construction:'Construction',accident:'Accident',other:'Other'})[reason];
export const remainingLabel=(until:number|null,now:number)=>until===null?'until cleared':now>=until?'ended':Math.ceil(until-now)+' min remaining';
export function impactRowLabel(row:Impact) {
  if (!row.found) return 'no detour';
  if (row.delta_s===null) return 'unavailable';
  return (row.delta_s>=0?'+':'')+(row.delta_s/60).toFixed(1)+' min';
}
