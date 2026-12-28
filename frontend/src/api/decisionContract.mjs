const num = Number.isFinite;
const str = (x) => typeof x === 'string';
const bool = (x) => typeof x === 'boolean';
const oneOf =
  (...values) =>
  (x) =>
    values.includes(x);
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const fields = (obj, schema) =>
  record(obj) && Object.entries(schema).every(([k, test]) => test(obj[k]));
const rows = (schema) => (x) =>
  Array.isArray(x) && x.every((row) => fields(row, schema));
const settings = { nowcast: bool, deadhead: oneOf('matrix', 'astar') };
const decision = {
  time_min: num,
  outcome: oneOf('applied', 'no_change', 'skipped'),
  moves: num,
  proxy_cur: num,
  proxy_new: num,
  improvement: num,
  hysteresis: num,
  routes: rows({
    route: num,
    name: str,
    demand: num,
    cycle_s: num,
    buses_before: num,
    target: num,
  }),
};
const moves = rows({
  time_min: num,
  bus: num,
  from_route: num,
  to_route: num,
  entry_stop: num,
  entry_stop_name: str,
  deadhead_s: num,
  astar_nodes: num,
  kind: oneOf('manual', 'controller', 'anomaly'),
  cancelled: bool,
});
const estimates = rows({
  stop: num,
  name: str,
  multiplier: num,
  alpha: num,
  beta: num,
});
export function decisionContract(path, method, data) {
  const url = path.split('?')[0];
  let valid;
  if (method === 'GET' && url === '/api/decision')
    valid =
      record(data) &&
      (data.available === false ||
        (data.available === true && fields(data, decision)));
  else if (method === 'GET' && url === '/api/moves')
    valid = fields(data, { moves });
  else if (method === 'GET' && url === '/api/nowcast')
    valid = fields(data, { enabled: bool, stops: estimates });
  else if (method === 'POST' && url === '/api/config/sim')
    valid = fields(data, settings);
  else return undefined;
  return valid
    ? { ok: true }
    : { ok: false, field: url, reason: 'missing or invalid response fields' };
}
