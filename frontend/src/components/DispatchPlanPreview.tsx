export type DropoffMode = 'none' | 'pct80' | 'fixed1' | 'fixed2';

export const DROPOFF_LABELS: Record<DropoffMode, string> = {
  none: 'Everyone rides to the destination',
  pct80: '80% get off (rounded)',
  fixed1: '1 person gets off',
  fixed2: '2 people get off',
};

export interface DispatchPreviewStopRow {
  idx: number;
  name: string;
  arrived_onboard: number;
  got_off: number;
  boarded: number;
  leaving_onboard: number;
  still_waiting: number;
}

export interface DispatchPreviewBus {
  bus_id: number;
  bus_index: number;
  stops: DispatchPreviewStopRow[];
}

export interface DispatchPreviewSummaryStop {
  idx: number;
  name: string;
  initial_waiting: number;
  total_got_off: number;
  total_boarded: number;
  still_waiting: number;
}

export interface DispatchPreviewResponse {
  simulated_preview: boolean;
  service: string;
  destination: string;
  stop_count: number;
  dropoff_mode: DropoffMode;
  capacity: number;
  required: number;
  budget: number;
  available_reserve: number;
  assigned: number;
  limiting_factor: 'capacity' | 'budget' | 'fleet';
  assigned_reason: string;
  assigned_bus_ids: number[];
  buses: DispatchPreviewBus[];
  summary_stops: DispatchPreviewSummaryStop[];
  totals: {
    waiting: number;
    picked_up: number;
    delivered_to_b: number;
    got_off_earlier: number;
    still_waiting: number;
    balanced_demand: boolean;
    balanced_riders: boolean;
  };
}

export interface AppliedDispatchPlan {
  fingerprint: string;
  service: string;
  from: string;
  to: string;
  stops: Array<{ name: string; waiting: number }>;
  budget: number;
  capacity: number;
  dropoffMode: DropoffMode;
  preview: DispatchPreviewResponse;
}

export function DispatchPlanPreview({
  plan,
  currentFingerprint,
  onClear,
}: {
  plan: AppliedDispatchPlan | null;
  currentFingerprint?: string;
  onClear?: () => void;
}) {
  if (!plan) {
    return (
      <section className="lr-card" data-testid="dispatch-plan-empty">
        <h2 className="lr-card-title">Planner dispatch preview</h2>
        <p className="lr-help" style={{ marginBottom: 0 }}>
          No planner path applied yet. Choose a route in <strong>Crowd planner</strong> and click{' '}
          <strong>Apply this plan to fleet</strong> to inspect the 5-step C-computed dispatch preview.
        </p>
      </section>
    );
  }

  const isOutOfDate =
    currentFingerprint !== undefined && currentFingerprint !== plan.fingerprint;
  const { preview } = plan;

  return (
    <section className="lr-card" data-testid="dispatch-plan-preview">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <h2 className="lr-card-title" style={{ margin: 0 }}>
          Dispatch preview: {preview.service} ({plan.from} → {preview.destination})
        </h2>
        {onClear && (
          <button type="button" className="lr-btn" onClick={onClear}>
            Clear plan
          </button>
        )}
      </div>
      <p className="lr-help" style={{ marginTop: '0.35rem' }}>
        Simulated dispatch preview on planner path (BMTC GTFS path; does not modify the live simulation). Drop-off assumption:{' '}
        <strong>{DROPOFF_LABELS[preview.dropoff_mode]}</strong>.
      </p>

      {isOutOfDate && (
        <div className="lr-note-warn" role="status" data-testid="dispatch-plan-stale" style={{ marginBottom: '0.75rem' }}>
          <strong>Plan out of date:</strong> The trip, crowd, budget, or closures changed in Crowd planner. Re-apply the plan to update these counts.
        </div>
      )}

      <ol style={{ display: 'grid', gap: '0.75rem', paddingLeft: '1.25rem', margin: 0 }}>
        <li>
          <strong>Plan received:</strong> Route {preview.service} to {preview.destination} · {preview.stop_count} stops ·{' '}
          {preview.totals.waiting} waiting (pickup stops only; destination excluded).
        </li>
        <li>
          <strong>Capacity checked:</strong> {preview.capacity} seats/bus · {preview.required} required · {preview.budget} budget ·{' '}
          {preview.available_reserve} available reserve.
        </li>
        <li>
          <strong>Buses assigned:</strong>{' '}
          {preview.assigned > 0
            ? `${preview.assigned} bus(es) — IDs: ${preview.assigned_bus_ids.map((id) => `#${id}`).join(', ')}`
            : '0 buses assigned'}
          . Limiting factor: <strong>{preview.limiting_factor}</strong>. {preview.assigned_reason}
        </li>
        <li>
          <strong>Trip in progress (per stop, sequential buses):</strong>
          {preview.buses.length === 0 ? (
            <p className="lr-help" style={{ margin: '0.25rem 0 0' }}>No buses ran.</p>
          ) : (
            preview.buses.map((bus) => (
              <div key={bus.bus_id} style={{ marginTop: '0.5rem' }}>
                <div style={{ fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.2rem' }}>
                  Bus {bus.bus_index} (Reserve #{bus.bus_id})
                </div>
                <div className="lr-table-wrap">
                  <table className="lr-table" aria-label={`Bus ${bus.bus_id} stop trace`}>
                    <thead>
                      <tr>
                        <th scope="col">Stop</th>
                        <th scope="col">Onboard on arrival</th>
                        <th scope="col">Got off</th>
                        <th scope="col">Boarded</th>
                        <th scope="col">Still waiting</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bus.stops.map((st) => (
                        <tr key={`${bus.bus_id}-${st.idx}`}>
                          <th scope="row">{st.name}</th>
                          <td>{st.arrived_onboard}</td>
                          <td>{st.got_off}</td>
                          <td>{st.boarded}</td>
                          <td>{st.still_waiting}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </li>
        <li>
          <strong>Trip completed:</strong> Picked up <strong>{preview.totals.picked_up}</strong> · Delivered to {preview.destination}{' '}
          <strong>{preview.totals.delivered_to_b}</strong> · Got off earlier{' '}
          <strong>{preview.totals.got_off_earlier}</strong> · Still waiting{' '}
          <strong>{preview.totals.still_waiting}</strong>.
          <div className="lr-help" style={{ marginTop: '0.25rem', marginBottom: 0 }}>
            Balance check: {preview.totals.waiting} waiting = {preview.totals.picked_up} picked up + {preview.totals.still_waiting} still waiting{' '}
            ({preview.totals.balanced_demand ? 'ok' : 'mismatch'}) · {preview.totals.picked_up} picked up = {preview.totals.delivered_to_b} delivered + {preview.totals.got_off_earlier} got off earlier{' '}
            ({preview.totals.balanced_riders ? 'ok' : 'mismatch'}).
          </div>
        </li>
      </ol>
    </section>
  );
}
