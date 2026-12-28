// Shared by the browser and the Node contract runner. Arrays describe element schemas.
const n='number', s='string', b='boolean', nullable='nullable number';
const numbers = names => Object.fromEntries(names.split(' ').map(key=>[key,n]));
const impact={...numbers('route leg old_time_s new_time_s nodes_explored'),delta_s:nullable,found:b};
const block={...numbers('block_id scheduled_min edge'),until_min:nullable,reason:['enum','construction','other','accident','flood'],text:s,impact:[impact]};
const result={...numbers('buses board_clear_min delivered_min mean_wait_s max_wait_s full_bus_events still_waiting'),cleared:b};
const patterns=['enum','short','uniform','long','hub'];
const inject=numbers('stop count time_s');
const schemas={
  'GET /api/stops':{stops:[{...numbers('idx node scale multiplier lat lng route pos first_flag_min'),type:s,name:s,event_active:b}]},
  'POST /api/inject':inject,'POST /api/crowd':inject,'POST /api/sim/ride':{ok:b},'POST /api/multiplier':{ok:b},
  'POST /api/drill':{route:n,route_name:s,crowd_total:n,assumptions:s,best_case:['enum','short'],worst_case:['enum','long'],
    recommended_best:nullable,recommended_worst:nullable,
    patterns:[{pattern:patterns,results:[result],recommended_buses:nullable,alight_by_stop:[n]}]},
  'GET /api/edges/near':{edges:[{...numbers('edge from to class length_m factor lat lng'),road:s,blocked:b}]},
  'POST /api/blocks':block,'POST /api/blocks/clear':numbers('block_id scheduled_min'),
  'GET /api/blocks':{blocks:[{...block,since:n,until:nullable,status:['enum','active','scheduled']}]},
  'GET /api/flow':{...numbers('boarded alighted waiting oldest_wait_s'),destinations:[{stop:n,name:s,count:n}]},
  'GET /api/od':{stops:[n],matrix:[[n]]},
  'GET /api/series':{points:[numbers('t_min arrived boarded waiting mean_wait_boarded_s full_bus_events buses_running')],
    routes:[{route:n,points:[numbers('t_min boarded mean_wait_s')]}]},
};
function check(shape,value,path) {
  const fail=reason=>({ok:false,field:path||'root',reason});
  if (Array.isArray(shape)) {
    if (shape[0]==='enum') return shape.slice(1).includes(value)?null:fail('unknown value');
    if (!Array.isArray(value)) return fail('expected array');
    for (const [i,item] of value.entries()) {
      const err=check(shape[0],item,path+'['+i+']');
      if (err) return err;
    }
  } else if (typeof shape==='object') {
    if (!value || typeof value!=='object' || Array.isArray(value)) return fail('expected object');
    for (const [key,child] of Object.entries(shape)) {
      const err=check(child,value[key],path?path+'.'+key:key);
      if (err) return err;
    }
  } else if (shape===nullable || shape===n) {
    if (!(shape===nullable && value===null) && !Number.isFinite(value)) return fail('expected '+shape);
  } else if (typeof value!==shape) return fail('expected '+shape);
  return null;
}
export function crowdContract(path,method,value) {
  const key=method.toUpperCase()+' '+path.split('?')[0];
  if (!(key in schemas)) return undefined;
  const err=check(schemas[key],value,'');
  if (err) return err;
  if (key==='GET /api/od' && (value.matrix.length!==value.stops.length || value.matrix.some(row=>row.length!==value.stops.length)))
    return {ok:false,field:'matrix',reason:'expected a square matrix in stop order'};
  return {ok:true};
}
