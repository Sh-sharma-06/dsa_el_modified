import { useState } from 'react';
import type { RouteService } from '../lib/routeGraph';

export const ROUTE_COLORS = [
  '#095db3', // blue
  '#0f766e', // teal
  '#7c3aed', // violet
  '#b45309', // amber
  '#be185d', // pink
  '#0369a1', // sky
  '#4d7c0f', // olive
  '#4338ca', // indigo
] as const;

export function routeColorForIndex(index: number): string {
  return ROUTE_COLORS[((index % ROUTE_COLORS.length) + ROUTE_COLORS.length) % ROUTE_COLORS.length];
}

export interface CandidateLegendEntry {
  key: string;
  route: RouteService;
  color: string;
  estimatedMin: number | null;
  km: number;
  served: number;
  waiting: number;
  busesToClear: number;
  recommended: boolean;
  blocked: boolean;
  assumedSpeed: boolean;
}

export interface CandidateRouteLegendProps {
  entries: CandidateLegendEntry[];
  selectedKey: string | null;
  onSelect: (entry: CandidateLegendEntry) => void;
  maxVisible?: number;
}

export function CandidateRouteLegend({
  entries,
  selectedKey,
  onSelect,
  maxVisible = 4,
}: CandidateRouteLegendProps) {
  const [expanded, setExpanded] = useState(false);

  if (entries.length === 0) return null;

  const hasMore = entries.length > maxVisible;
  const visibleEntries = expanded || !hasMore ? entries : entries.slice(0, maxVisible);

  return (
    <section className="lr-card" data-testid="candidate-route-legend" aria-label="Candidate routes legend">
      <div className="lr-legend-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <h2 className="lr-card-title" style={{ margin: 0 }}>
          Candidate routes ({entries.length})
        </h2>
        {hasMore && (
          <button
            type="button"
            className="lr-btn"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            {expanded ? `Show top ${maxVisible}` : `Show all ${entries.length} candidates`}
          </button>
        )}
      </div>

      <div className="lr-table-wrap" style={{ marginTop: '0.5rem' }}>
        <table className="lr-table" aria-label="Candidate routes">
          <thead>
            <tr>
              <th scope="col">Path</th>
              <th scope="col">Est. min</th>
              <th scope="col">km</th>
              <th scope="col">Pickups</th>
              <th scope="col">Buses to clear</th>
            </tr>
          </thead>
          <tbody>
            {visibleEntries.map((entry) => {
              const isSelected = entry.key === selectedKey;
              return (
                <tr
                  key={entry.key}
                  data-testid={`legend-row-${entry.key}`}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-blocked={entry.blocked ? 'true' : 'false'}
                  style={{
                    background: isSelected ? '#eff6ff' : undefined,
                    outline: isSelected ? `2px solid ${entry.color}` : undefined,
                  }}
                >
                  <th scope="row">
                    <button
                      type="button"
                      onClick={() => onSelect(entry)}
                      aria-pressed={isSelected}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: 'pointer',
                        textAlign: 'left',
                        font: 'inherit',
                        color: 'inherit',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          display: 'inline-block',
                          width: '18px',
                          height: '0',
                          borderTop: `${entry.recommended ? 4 : 3}px ${entry.blocked ? 'dashed' : 'solid'} ${entry.color}`,
                          flexShrink: 0,
                        }}
                      />
                      <span>{entry.route.service}</span>
                      {entry.recommended && (
                        <span
                          className="lr-badge"
                          style={{
                            background: '#dbeafe',
                            color: '#1e40af',
                            padding: '0.1rem 0.35rem',
                            borderRadius: '4px',
                            fontSize: '0.72rem',
                            fontWeight: 600,
                          }}
                        >
                          Recommended
                        </span>
                      )}
                      {entry.blocked && (
                        <span
                          className="lr-badge"
                          style={{
                            background: '#fee2e2',
                            color: '#991b1b',
                            padding: '0.1rem 0.35rem',
                            borderRadius: '4px',
                            fontSize: '0.72rem',
                            fontWeight: 600,
                          }}
                        >
                          Blocked
                        </span>
                      )}
                    </button>
                  </th>
                  <td>
                    {entry.estimatedMin === null ? '—' : entry.estimatedMin.toFixed(1)}
                    {entry.assumedSpeed && entry.estimatedMin !== null ? (
                      <span style={{ display: 'block', fontSize: '0.7rem', color: '#92400e' }}>
                        estimated, no live traffic
                      </span>
                    ) : null}
                  </td>
                  <td>{entry.km.toFixed(2)}</td>
                  <td>
                    {entry.blocked ? '0' : entry.served} of {entry.waiting}
                  </td>
                  <td>{entry.busesToClear}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
