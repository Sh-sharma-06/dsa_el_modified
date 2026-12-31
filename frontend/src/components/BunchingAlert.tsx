import { useMemo, useState } from 'react';
import { detectBunching } from '../lib/bunching';
import { useAppState } from '../state/AppState';
import '../layoutRedesign.css';

/** Detects same-route bus bunching and previews holding the trailing bus to restore spacing. */
export function BunchingAlert() {
  const { state, routes } = useAppState();
  const [previewKey, setPreviewKey] = useState<string | null>(null);

  const alerts = useMemo(() => {
    if (!state || !routes) return [];
    return detectBunching(state.buses, routes.routes);
  }, [state, routes]);

  return (
    <section className="lr-card" data-testid="bunching-alert">
      <h2 className="lr-card-title">Bus bunching alert</h2>
      {!state || !routes ? (
        <p className="lr-help">Waiting for live fleet positions.</p>
      ) : alerts.length === 0 ? (
        <p className="lr-status-line">
          No bus bunching detected — running buses are spaced more than 1 stop / 2.5 min apart (estimated).
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {alerts.map((alert) => {
            const key = `${alert.routeId}-${alert.trailBusId}-${alert.leadBusId}`;
            const showingPreview = previewKey === key;
            const projectedHeadway = Math.min(
              alert.targetHeadwayMin,
              Math.round((alert.headwayMin + alert.suggestedHoldMin) * 10) / 10,
            );
            return (
              <div key={key} className="lr-note-warn" role="status">
                <div>
                  <strong>{alert.routeName}:</strong> Bus {alert.trailBusId} is trailing Bus {alert.leadBusId} by{' '}
                  {alert.stopGap} stop(s) (~{alert.headwayMin.toFixed(1)} min estimated).
                </div>
                <div className="lr-btn-row" style={{ marginTop: '0.35rem' }}>
                  <button
                    type="button"
                    className="lr-btn"
                    onClick={() => setPreviewKey(showingPreview ? null : key)}
                  >
                    {showingPreview ? 'Hide hold preview' : `Preview holding Bus ${alert.trailBusId}`}
                  </button>
                </div>
                {showingPreview && (
                  <p style={{ margin: '0.35rem 0 0', fontSize: '0.78rem' }}>
                    <strong>Hold preview (not applied to live sim):</strong> Holding Bus {alert.trailBusId} for{' '}
                    <strong>{alert.suggestedHoldMin.toFixed(1)} min</strong> widens estimated headway from{' '}
                    {alert.headwayMin.toFixed(1)} min → {projectedHeadway.toFixed(1)} min (target even spacing:{' '}
                    {alert.targetHeadwayMin.toFixed(1)} min).
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
