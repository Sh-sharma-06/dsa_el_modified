import type { RouteSeries } from '../api/crowdTypes';
export function routeSeriesRows(routes:RouteSeries[]) {
  const rows=new Map<number,Record<string,number|null>>();
  for (const route of routes) for (const p of route.points) {
    const row=rows.get(p.t_min) ?? {t_min:p.t_min,...Object.fromEntries(routes.map(r=>['r'+r.route,null]))};
    row['r'+route.route]=p.mean_wait_s/60;
    rows.set(p.t_min,row);
  }
  return [...rows.values()].sort((a,b)=>Number(a.t_min)-Number(b.t_min));
}
