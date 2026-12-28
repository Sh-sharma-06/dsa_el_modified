import { useEffect, useState } from 'react';
import { crowdApi } from '../api/crowdClient';
import type {
  BlockCreated,
  BlockRequest,
  Impact,
  Reason,
  RoadEdge,
} from '../api/crowdTypes';
import { impactRowLabel, reasonLabel } from '../lib/blocks';
import { clockHHMM } from '../lib/format';
import { useAppState } from '../state/AppState';
import { ErrorToast } from './CrowdShared';

const REASONS: Reason[] = ['flood', 'construction', 'accident', 'other'];

/** Renders an impact table showing detour times and unreachable legs for a road block. */
export function BlockImpactTable({ impact }: { impact: Impact[] }) {
  if (impact.length === 0) {
    return (
      <p className="muted-text">No active route legs cross this road edge.</p>
    );
  }
  return (
    <div className="crowd-table">
      <table className="data-table">
        <thead>
          <tr>
            <th>Route</th>
            <th>Leg</th>
            <th>Old time</th>
            <th>New time</th>
            <th>Delta</th>
            <th>Nodes explored</th>
          </tr>
        </thead>
        <tbody>
          {impact.map((row) => (
            <tr key={`${row.route}-${row.leg}`}>
              <td>R{row.route + 1}</td>
              <td>Leg {row.leg}</td>
              <td>{(row.old_time_s / 60).toFixed(1)} min</td>
              <td>
                {row.found && row.new_time_s >= 0
                  ? `${(row.new_time_s / 60).toFixed(1)} min`
                  : '—'}
              </td>
              <td>{impactRowLabel(row)}</td>
              <td>{row.nodes_explored}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Modal dialog for scheduling a road block with reason, note, and optional duration. */
export function BlockDialog({
  edge,
  onClose,
}: {
  edge: RoadEdge;
  onClose: () => void;
}) {
  const { notifyBlocksChanged, pollStateNow } = useAppState();
  const [reason, setReason] = useState<Reason | ''>('');
  const [text, setText] = useState<string>('');
  const [durationMode, setDurationMode] = useState<'duration' | 'until_cleared'>(
    'duration',
  );
  const [durationMin, setDurationMin] = useState<number>(30);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pending, setPending] = useState<boolean>(false);
  const [error, setError] = useState<unknown>(null);
  const [created, setCreated] = useState<BlockCreated | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason) {
      setValidationError('Please select a reason for blocking this road.');
      return;
    }
    if (
      durationMode === 'duration' &&
      (!Number.isFinite(durationMin) || durationMin < 5 || durationMin > 480)
    ) {
      setValidationError('Duration must be between 5 and 480 minutes.');
      return;
    }
    setValidationError(null);
    setError(null);
    setPending(true);

    const payload: BlockRequest =
      durationMode === 'duration'
        ? { edge: edge.edge, reason, text, duration_min: durationMin }
        : { edge: edge.edge, reason, text };

    try {
      const res = await crowdApi.block(payload);
      setCreated(res);
      notifyBlocksChanged();
      void pollStateNow();
    } catch (err: unknown) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="block-dialog-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Block road"
        className="block-dialog panel-card"
      >
        <div className="panel-header-row">
          <h2>Block road: {edge.road.trim() || 'unnamed road'}</h2>
          <button
            type="button"
            className="action-btn"
            onClick={onClose}
            aria-label="Close block dialog"
          >
            Close
          </button>
        </div>

        <p className="muted-text">
          Edge #{edge.edge} · Class {edge.class} · {Math.round(edge.length_m)} m
          · Factor {edge.factor.toFixed(2)}
        </p>

        {created ? (
          <div data-testid="block-created-summary">
            <p className="crowd-summary">
              {reasonLabel(created.reason)} block takes effect at{' '}
              <strong>{clockHHMM(created.scheduled_min)}</strong>
              {created.until_min !== null
                ? ` until ${clockHHMM(created.until_min)}`
                : ' (until cleared)'}
              .
            </p>
            <BlockImpactTable impact={created.impact} />
            <div className="btn-row">
              <button
                type="button"
                className="action-btn action-btn--primary"
                onClick={onClose}
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form noValidate onSubmit={(e) => void handleSubmit(e)}>
            <fieldset disabled={pending} className="block-dialog__fields">
              <label className="field-group">
                <span>Reason</span>
                <select
                  aria-label="Block reason"
                  required
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value as Reason | '');
                    setValidationError(null);
                  }}
                >
                  <option value="">Select reason...</option>
                  {REASONS.map((r) => (
                    <option key={r} value={r}>
                      {reasonLabel(r)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-group">
                <span>Note (max 120 characters)</span>
                <input
                  type="text"
                  aria-label="Block note"
                  maxLength={120}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Optional description"
                />
              </label>

              <fieldset>
                <legend>Duration</legend>
                <label>
                  <input
                    type="radio"
                    name="duration-mode"
                    checked={durationMode === 'duration'}
                    onChange={() => setDurationMode('duration')}
                  />
                  Timed duration
                </label>
                <label>
                  <input
                    type="radio"
                    name="duration-mode"
                    checked={durationMode === 'until_cleared'}
                    onChange={() => setDurationMode('until_cleared')}
                  />
                  Until cleared
                </label>
              </fieldset>

              {durationMode === 'duration' && (
                <label className="field-group">
                  <span>Duration (minutes, 5 to 480)</span>
                  <input
                    type="number"
                    aria-label="Duration minutes"
                    min={5}
                    max={480}
                    step={5}
                    value={durationMin}
                    onChange={(e) => setDurationMin(Number(e.target.value))}
                  />
                </label>
              )}
            </fieldset>

            {validationError && (
              <p role="alert" className="error-text">
                {validationError}
              </p>
            )}
            <ErrorToast error={error} />

            <div className="btn-row">
              <button
                type="submit"
                className="action-btn action-btn--primary"
                disabled={pending}
              >
                {pending ? 'Submitting…' : 'Submit'}
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={onClose}
                disabled={pending}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
