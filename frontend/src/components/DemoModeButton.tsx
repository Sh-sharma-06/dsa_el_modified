import { useState } from 'react';
import { ApiError, postJson } from '../api/client';
import type { InjectResponse, SimControlResponse } from '../api/types';
import { useAppState } from '../state/AppState';
import '../layoutRedesign.css';

export const DEMO_BURST_COUNT = 450;

export interface DemoSurgeInfo {
  stop: number;
  count: number;
  stopName: string;
}

/**
 * Loads a fixed, clearly labeled demo scenario (450 waiting passengers) where
 * demand clearly exceeds free seats so the headline says an extra bus is needed.
 */
export function DemoModeButton({
  onDemoLoaded,
}: {
  onDemoLoaded?: (surge: DemoSurgeInfo) => void;
} = {}) {
  const { routes, stops, connectionStatus, pollStateNow, refreshDashboardNow } = useAppState();
  const [loading, setLoading] = useState(false);
  const [demoNote, setDemoNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleLoadDemo = async () => {
    setLoading(true);
    setError(null);
    try {
      const targetRoute = routes?.routes[0];
      const targetStop = targetRoute?.stops[0] ?? stops[0]?.idx ?? 0;
      const stopName = stops.find((s) => s.idx === targetStop)?.name ?? `Stop ${targetStop}`;

      await postJson<SimControlResponse>('/api/sim/control', { action: 'reset' });
      await postJson<InjectResponse>('/api/inject', {
        stop: targetStop,
        count: DEMO_BURST_COUNT,
      });
      await Promise.all([pollStateNow(), refreshDashboardNow()]);
      onDemoLoaded?.({ stop: targetStop, count: DEMO_BURST_COUNT, stopName });
      setDemoNote(
        `Demo surge loaded (simulated): reset baseline and added ${DEMO_BURST_COUNT} waiting passengers at ${stopName}.`,
      );
    } catch (err: unknown) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Could not load demo scenario.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="lr-card" data-testid="demo-mode">
      <h2 className="lr-card-title">Demo mode</h2>
      <ol className="lr-demo-steps">
        <li>Load surge</li>
        <li>See the recommendation</li>
        <li>Compare without and with</li>
        <li>Press Start</li>
      </ol>
      <div className="lr-btn-row">
        <button
          type="button"
          className="lr-btn lr-btn--primary"
          disabled={loading || connectionStatus === 'disconnected'}
          onClick={() => void handleLoadDemo()}
        >
          {loading ? 'Loading demo…' : `Demo mode: load ${DEMO_BURST_COUNT}-rider surge`}
        </button>
      </div>
      {demoNote && (
        <div className="lr-note-warn" role="status" style={{ marginTop: '0.5rem' }}>
          <strong>Demo scenario:</strong> {demoNote}
        </div>
      )}
      {error && (
        <p className="lr-error-line" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
