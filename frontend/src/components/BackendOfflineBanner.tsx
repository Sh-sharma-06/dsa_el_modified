import { BACKEND_START_COMMAND } from '../api/client';
import { useAppState } from '../state/AppState';
import '../layoutRedesign.css';

/** Single clear banner when the C backend is not running, with a Retry button. */
export function BackendOfflineBanner() {
  const { connectionStatus, pollStateNow, refreshDashboardNow } = useAppState();
  if (connectionStatus === 'connected') return null;

  return (
    <div className="lr-offline-banner" role="alert" data-testid="backend-offline-banner">
      <div>
        <strong>Backend is not running.</strong> Start it with:{' '}
        <code>{BACKEND_START_COMMAND}</code>
      </div>
      <button
        type="button"
        className="lr-btn"
        onClick={() => {
          void Promise.all([pollStateNow(), refreshDashboardNow()]);
        }}
      >
        Retry
      </button>
    </div>
  );
}
