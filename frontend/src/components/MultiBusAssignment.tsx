import { useMemo, useState } from 'react';
import { DEFAULT_BUS_CAPACITY } from '../lib/routeGraph';
import { assignSpareBuses } from '../lib/multiDispatch';
import { useAppState } from '../state/AppState';
import '../layoutRedesign.css';

/** Recommends sequential assignment for 1 to 3 spare buses, reducing demand after each bus. */
export function MultiBusAssignment() {
  const { state, routes, config } = useAppState();
  const [spareCount, setSpareCount] = useState<number>(2);
  const capacity = config?.capacity ?? DEFAULT_BUS_CAPACITY;

  const snapshots = useMemo(() => {
    const queues = new Map(state?.queues.map((q) => [q.stop, q.waiting]));
    return (routes?.routes ?? []).map((route) => {
      const pickups = [...new Set(route.stops)].filter((s) => (queues.get(s) ?? 0) > 0);
      const waiting = pickups.reduce((sum, s) => sum + (queues.get(s) ?? 0), 0);
      const freeSeats = (state?.buses ?? [])
        .filter((b) => b.state === 'running' && b.route === route.id)
        .reduce((sum, b) => sum + Math.max(0, (b.capacity ?? capacity) - b.load), 0);
      return { id: route.id, name: route.name, waiting, freeSeats };
    });
  }, [state, routes, capacity]);

  const plan = useMemo(
    () => assignSpareBuses(snapshots, spareCount, capacity),
    [snapshots, spareCount, capacity],
  );
  const totalExtra = plan.reduce((sum, step) => sum + step.extraPickups, 0);

  return (
    <section className="lr-card" data-testid="multi-bus-assignment">
      <h2 className="lr-card-title">Multi-bus assignment (1–3 spare buses)</h2>
      <p className="lr-help">
        Assigns each spare bus ({capacity} seats) one at a time against simulated queues, subtracting its pickups before choosing the next bus.
      </p>
      <div className="spare-eta-controls">
        <label htmlFor="multi-spare-count">Spare buses to assign</label>
        <select
          id="multi-spare-count"
          value={spareCount}
          onChange={(e) => setSpareCount(Number(e.target.value))}
        >
          <option value={1}>1 bus</option>
          <option value={2}>2 buses</option>
          <option value={3}>3 buses</option>
        </select>
      </div>
      {!state || !routes ? (
        <p className="lr-help">Waiting for fleet and queue data.</p>
      ) : plan.length === 0 ? (
        <p className="lr-status-line">No extra buses needed — running free seats cover all reported queues.</p>
      ) : (
        <>
          <p className="lr-status-line">
            Planned {plan.length} bus(es) picking up <strong>{totalExtra}</strong> extra simulated passengers.
          </p>
          <div className="lr-table-wrap" style={{ marginTop: '0.45rem' }}>
            <table className="lr-table" aria-label="Sequential spare bus assignment">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Route</th>
                  <th>Gap before</th>
                  <th>Extra pickups</th>
                  <th>Gap after</th>
                </tr>
              </thead>
              <tbody>
                {plan.map((step) => (
                  <tr key={step.busNumber}>
                    <th scope="row">Spare #{step.busNumber}</th>
                    <td>{step.routeName}</td>
                    <td>{step.gapBefore}</td>
                    <td>{step.extraPickups}</td>
                    <td>{step.gapAfter}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
