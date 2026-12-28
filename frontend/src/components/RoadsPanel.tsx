import { useCallback, useEffect, useRef, useState } from 'react';
import { crowdApi } from '../api/crowdClient';
import type { RoadBlock } from '../api/crowdTypes';
import { usePolling } from '../hooks/usePolling';
import { reasonLabel, remainingLabel } from '../lib/blocks';
import { clockHHMM } from '../lib/format';
import { useAppState } from '../state/AppState';
import { BlockImpactTable } from './BlockDialog';
import { formatErrorText } from './CrowdShared';

const POLL_BLOCKS_MS = 5000;

/** Displays scheduled and active road blocks, impact detours, and clear controls. */
export function RoadsPanel() {
  const {
    state,
    selectedBlock,
    setSelectedBlock,
    blocksRefreshSeq,
    pollStateNow,
  } = useAppState();

  const [blocks, setBlocks] = useState<RoadBlock[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [clearingId, setClearingId] = useState<number | null>(null);
  const [toast, setToast] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadBlocks = useCallback(async () => {
    try {
      const res = await crowdApi.blocks();
      if (!mountedRef.current) return;
      setBlocks(res.blocks);
      setLoadError(null);
      setSelectedBlock(
        selectedBlock
          ? (res.blocks.find((b) => b.block_id === selectedBlock.block_id) ??
              null)
          : null,
      );
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setLoadError(err);
    }
  }, [selectedBlock, setSelectedBlock]);

  // Keep selectedBlock sync decoupled from polling callback churn.
  const selectedBlockIdRef = useRef<number | null>(
    selectedBlock?.block_id ?? null,
  );
  useEffect(() => {
    selectedBlockIdRef.current = selectedBlock?.block_id ?? null;
  }, [selectedBlock]);

  const pollBlocks = useCallback(async () => {
    try {
      const res = await crowdApi.blocks();
      if (!mountedRef.current) return;
      setBlocks(res.blocks);
      setLoadError(null);
      const selId = selectedBlockIdRef.current;
      if (selId !== null) {
        const updated = res.blocks.find((b) => b.block_id === selId) ?? null;
        setSelectedBlock(updated);
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setLoadError(err);
    }
  }, [setSelectedBlock]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void pollBlocks();
    });
    return () => {
      cancelled = true;
    };
  }, [pollBlocks, blocksRefreshSeq]);

  usePolling(pollBlocks, POLL_BLOCKS_MS);

  async function handleClear(blockId: number) {
    setClearingId(blockId);
    setToast(null);
    try {
      const res = await crowdApi.clear(blockId);
      if (!mountedRef.current) return;
      setToast({
        kind: 'success',
        text: `Block #${res.block_id} clearing at ${clockHHMM(res.scheduled_min)}`,
      });
      await pollBlocks();
      void pollStateNow();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setToast({ kind: 'error', text: formatErrorText(err) });
    } finally {
      if (mountedRef.current) setClearingId(null);
    }
  }

  const nowMin = state?.clock_min ?? 360;

  return (
    <div className="panel-stack" data-testid="roads-panel">
      <section className="panel-card">
        <div className="panel-header-row">
          <h2>Road blocks</h2>
          <button
            type="button"
            className="action-btn"
            onClick={() => void loadBlocks()}
          >
            Refresh
          </button>
        </div>
        <p className="muted-text">
          Use &ldquo;Select road&rdquo; on the map to inspect nearby road edges
          and schedule a closure. Selecting a block highlights its route legs on
          the map.
        </p>
      </section>

      {toast && (
        <div
          role={toast.kind === 'error' ? 'alert' : 'status'}
          className={`toast toast--${toast.kind}`}
          data-testid="roads-toast"
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="toast__close"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
          >
            x
          </button>
        </div>
      )}

      {Boolean(loadError) && (
        <div role="alert" className="crowd-toast" data-testid="roads-error">
          {formatErrorText(loadError)}
        </div>
      )}

      {blocks === null && !loadError ? (
        <div className="panel-card" data-testid="roads-loading">
          Loading road blocks...
        </div>
      ) : blocks !== null && blocks.length === 0 ? (
        <div className="panel-card" data-testid="roads-empty">
          No scheduled or active road blocks.
        </div>
      ) : (
        blocks?.map((block) => {
          const isSelected = selectedBlock?.block_id === block.block_id;
          const isClearing = clearingId === block.block_id;
          return (
            <section
              key={block.block_id}
              className={`panel-card ${isSelected ? 'road-block-card--selected' : ''}`}
              data-testid={`road-block-${block.block_id}`}
            >
              <div className="panel-header-row">
                <div className="badge-strip">
                  <span className="pill-tag pill-tag--warn">
                    {reasonLabel(block.reason)}
                  </span>
                  <span
                    className={`pill-tag ${block.status === 'active' ? 'pill-tag--warn' : 'pill-tag--muted'}`}
                  >
                    {block.status}
                  </span>
                  <strong>Edge #{block.edge}</strong>
                </div>
                <div className="btn-row">
                  <button
                    type="button"
                    className={`action-btn ${isSelected ? 'action-btn--primary' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() =>
                      setSelectedBlock(isSelected ? null : block)
                    }
                  >
                    {isSelected ? 'Hide map paths' : 'Show paths on map'}
                  </button>
                  <button
                    type="button"
                    className="action-btn action-btn--danger"
                    disabled={isClearing}
                    onClick={() => void handleClear(block.block_id)}
                  >
                    {isClearing ? 'Clearing…' : 'Clear'}
                  </button>
                </div>
              </div>

              {block.text && <p>{block.text}</p>}

              <p className="muted-text">
                Since {clockHHMM(block.since)} · Until{' '}
                {block.until === null
                  ? 'until cleared'
                  : clockHHMM(block.until)}{' '}
                · <strong>{remainingLabel(block.until, nowMin)}</strong>
              </p>

              <BlockImpactTable impact={block.impact} />
            </section>
          );
        })
      )}
    </div>
  );
}
