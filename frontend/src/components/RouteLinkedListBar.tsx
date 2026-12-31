import { useEffect, useState } from 'react';
import { parseJsonSafe } from '../api/client';

export interface LinkedListNodeInfo {
  index: number;
  name: string;
  is_head: boolean;
  is_tail: boolean;
  next: string | null;
}

export interface LinkedListRouteResponse {
  source: string;
  size: number;
  traversal: string;
  nodes: LinkedListNodeInfo[];
}

export function RouteLinkedListBar({
  stops,
  activeNodeIndex,
  onSelectNode,
  color = '#095db3',
}: {
  stops: string[];
  activeNodeIndex: number | null;
  onSelectNode: (index: number | null) => void;
  color?: string;
}) {
  const [result, setResult] = useState<{
    key: string;
    data: LinkedListRouteResponse | null;
    error: string | null;
  } | null>(null);

  const key = JSON.stringify(stops);

  useEffect(() => {
    if (!stops.length) return;
    let active = true;
    fetch('/api/linkedlist/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stops }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Linked list API error (${res.status})`);
        const data = (await parseJsonSafe(res)) as LinkedListRouteResponse;
        if (!active) return;
        setResult({ key, data, error: null });
      })
      .catch(() => {
        if (!active) return;
        setResult({
          key,
          data: null,
          error: 'Backend offline — C linked list traversal unavailable.',
        });
      });
    return () => {
      active = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!stops.length) return null;

  const data = result?.key === key ? result.data : null;
  const error = result?.key === key ? result.error : null;
  const activeNode =
    data && activeNodeIndex !== null ? data.nodes[activeNodeIndex] ?? null : null;

  return (
    <section
      className="lr-card"
      data-testid="route-linked-list"
      aria-label="Route linked list"
      style={{ borderLeft: `4px solid ${color}` }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <h2 className="lr-card-title" style={{ margin: 0 }}>
          Route linked list
        </h2>
        <span style={{ fontSize: '0.72rem', color: '#475569' }}>
          source: C <code>linkedlist.c</code>
        </span>
      </div>

      {error ? (
        <p className="lr-help" role="status" style={{ marginTop: '0.35rem', marginBottom: 0 }}>
          {error}
        </p>
      ) : !data ? (
        <p className="lr-help" style={{ marginTop: '0.35rem', marginBottom: 0 }}>
          Loading traversal from C linked list…
        </p>
      ) : (
        <>
          <div
            data-testid="linked-list-traversal"
            style={{
              display: 'flex',
              flexWrap: 'nowrap',
              overflowX: 'auto',
              maxWidth: '100%',
              alignItems: 'center',
              gap: '0.3rem',
              marginTop: '0.45rem',
              paddingBottom: '0.3rem',
              fontSize: '0.85rem',
              whiteSpace: 'nowrap',
            }}
          >
            {data.nodes.map((node) => {
              const isSelected = activeNodeIndex === node.index;
              const isNext =
                activeNode !== null && activeNode.next !== null && node.index === activeNode.index + 1;
              const tag =
                node.is_head && node.is_tail
                  ? ' (head, tail)'
                  : node.is_head
                    ? ' (head)'
                    : node.is_tail
                      ? ' (tail)'
                      : '';
              return (
                <span key={node.index} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    data-testid={`ll-node-${node.index}`}
                    data-next={isNext ? 'true' : 'false'}
                    onClick={() => onSelectNode(isSelected ? null : node.index)}
                    style={{
                      padding: '0.15rem 0.45rem',
                      borderRadius: '4px',
                      border: `2px solid ${isSelected ? color : isNext ? '#0f766e' : '#cbd5e1'}`,
                      background: isSelected ? color : isNext ? '#ccfbf1' : '#f8fafc',
                      color: isSelected ? '#ffffff' : '#0f172a',
                      cursor: 'pointer',
                      fontSize: '0.8rem',
                      fontWeight: isSelected || isNext ? 600 : 400,
                    }}
                  >
                    {node.name}{tag}
                  </button>
                  <span
                    aria-hidden="true"
                    data-testid={`ll-arrow-${node.index}`}
                    style={{
                      color: isSelected ? color : '#64748b',
                      fontWeight: isSelected ? 700 : 400,
                    }}
                  >
                    →
                  </span>
                </span>
              );
            })}
            <span style={{ color: '#64748b', fontFamily: 'monospace' }}>NULL</span>
          </div>

          {activeNode && (
            <p className="lr-help" data-testid="linked-list-status" style={{ marginTop: '0.4rem', marginBottom: 0 }}>
              {activeNode.is_tail || activeNode.next === null ? (
                <strong>Destination reached · next stop: none</strong>
              ) : (
                <>
                  Current: <strong>{activeNode.name}</strong> · Next stop:{' '}
                  <strong>{activeNode.next}</strong>
                </>
              )}
            </p>
          )}
          <details className="lr-details" style={{ marginTop: '0.35rem' }}>
            <summary>Show full list</summary>
            <p
              className="lr-help"
              data-testid="linked-list-full-text"
              style={{ marginTop: '0.25rem', marginBottom: 0, overflowWrap: 'anywhere' }}
            >
              {data.traversal}
            </p>
          </details>
        </>
      )}
    </section>
  );
}
