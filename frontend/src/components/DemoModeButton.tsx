import { useState } from 'react';
import { ApiError, postJson } from '../api/client';
import type { InjectResponse, SimControlResponse } from '../api/types';
import { useAppState } from '../state/AppState';
import '../layoutRedesign.css';

const DEMO_BURST_COUNT = 220;

/**
 * Loads a fixed, clearly labeled demo scenario where a crowd surge exceeds
 * running bus free seats so dispatching a spare bus clearly matters.
 */
export function DemoModeButton() {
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
      setDemoNote(
        `Demo scenario loaded (simulated): reset baseline and injected ${DEMO_BURST_COUNT} waiting passengers at ${stopName} so a spare bus clearly helps.`,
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }} data-testid="demo-mode">
      <div className="lr-btn-row" style={{ marginTop: 0 }}>
        <button
          type="button"
          className="lr-btn lr-btn--primary"
          disabled={loading || connectionStatus === 'disconnected'}
          onClick={() => void handleLoadDemo()}
        >
          {loading ? 'Loading demo…' : 'Demo mode: load surge scenario'}
        </button>
      </div>
      {demoNote && (
        <div className="lr-note-warn" role="status">
          <strong>Demo scenario:</strong> {demoNote}
        </div>
      )}
      {error && (
        <p className="lr-error-line" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
