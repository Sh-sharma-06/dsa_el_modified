import { DEFAULT_BUS_CAPACITY } from '../lib/routeGraph';
import { useAppState } from '../state/AppState';
import { HowItWorksStrip } from './HowItWorksStrip';
import '../layoutRedesign.css';

const FLEET_HOW_STEPS = [
  {
    tag: 'REAL' as const,
    title: 'Road network & traffic',
    body: 'Stops and road paths come from OpenStreetMap; travel times use live TomTom speeds when online.',
  },
  {
    tag: 'SIMULATED' as const,
    title: 'Live queues & buses',
    body: 'Passenger arrivals, queues, and bus loads run inside the C11 discrete-event simulation clock.',
  },
  {
    tag: 'LOGIC' as const,
    title: 'Free-seat vs queue check',
    body: 'Compares waiting riders against free seats on running buses, breaking ties by fastest A* trip.',
  },
  {
    tag: 'OUTPUT' as const,
    title: 'Extra-bus recommendation',
    body: 'Answers “Not yet” or recommends the route where one spare bus picks up the most extra riders.',
  },
];

/** Four live summary tiles for the Fleet optimization left column. */
export function FleetTiles() {
  const { state, config } = useAppState();
  const buses = state?.buses ?? [];
  const runningCount = buses.filter((b) => b.state === 'running').length;
  const reserveCount = buses.filter((b) => b.state === 'reserve').length;
  const waitingTotal = (state?.queues ?? []).reduce((sum, q) => sum + q.waiting, 0);
  const freeSeats = buses
    .filter((b) => b.state === 'running')
    .reduce((sum, b) => sum + Math.max(0, (b.capacity ?? config?.capacity ?? DEFAULT_BUS_CAPACITY) - b.load), 0);

  return (
    <section className="lr-card" aria-label="Fleet summary metrics">
      <div className="lr-tiles">
        <div className="lr-tile">
          <div className="lr-tile-value">{state ? runningCount : '—'}</div>
          <div className="lr-tile-label">Running buses</div>
        </div>
        <div className="lr-tile">
          <div className="lr-tile-value">{state ? reserveCount : '—'}</div>
          <div className="lr-tile-label">Reserve buses</div>
        </div>
        <div className="lr-tile">
          <div className="lr-tile-value">{state ? waitingTotal : '—'}</div>
          <div className="lr-tile-label">Waiting (simulated)</div>
        </div>
        <div className="lr-tile">
          <div className="lr-tile-value">{state ? freeSeats : '—'}</div>
          <div className="lr-tile-label">Free seats running</div>
        </div>
      </div>
    </section>
  );
}

/** Full-width fleet bus table shown below the 3-column workspace. */
export function FleetBusTable() {
  const { state, stops, routes } = useAppState();
  const busOptions = state?.buses ?? [];
  const routeOptions = routes?.routes ?? [];
  const stopNames = new Map(stops.map((stop) => [stop.idx, stop.name]));

  function stopName(id?: number) {
    return id === undefined || id < 0 ? 'Unavailable' : (stopNames.get(id) ?? `Stop ${id}`);
  }

  return (
    <section className="lr-card">
      <h2 className="lr-card-title">Fleet buses{state ? ` (${busOptions.length})` : ''}</h2>
      <p className="lr-help">
        Bus numbers identify simulation vehicles. For running buses, destination shows the last listed stop on the assigned loop.
      </p>
      <div className="lr-table-wrap">
        <table className="lr-table" aria-label="Fleet buses">
          <thead>
            <tr>
              {['Bus number', 'Initial stop', 'Current location', 'Destination', 'Status', 'Currently onboard'].map(
                (label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {[...busOptions]
              .sort((a, b) => a.id - b.id)
              .map((bus) => {
                const route = routeOptions.find((r) => r.id === bus.route);
                const location = bus.motion.moving
                  ? `${stopName(bus.motion.from_stop)} → ${stopName(bus.motion.to_stop)}`
                  : stopName(bus.stop_idx);
                const destination =
                  bus.state === 'deadhead'
                    ? stopName(bus.motion.to_stop)
                    : bus.state === 'running'
                      ? stopName(route?.stops.at(-1))
                      : 'Unassigned';
                return (
                  <tr key={bus.id}>
                    <th scope="row">{bus.id}</th>
                    <td>{stopName(bus.initial_stop)}</td>
                    <td>{location}</td>
                    <td>{destination}</td>
                    <td>{bus.state}</td>
                    <td>{bus.load}</td>
                  </tr>
                );
              })}
            {!busOptions.length && (
              <tr>
                <td colSpan={6}>{state ? 'Fleet is empty.' : 'Waiting for fleet data.'}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Bottom "How it works" strip for Fleet optimization. */
export function FleetHowItWorks() {
  return <HowItWorksStrip steps={FLEET_HOW_STEPS} />;
}
