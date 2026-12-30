import { useState } from 'react';
import type { RouteService } from '../lib/routeGraph';

/** Single source of truth for all Crowd planner map/legend/table/pathway colors. */
export const MAP_ROUTE_COLORS = {
  recommended: '#095db3', // solid blue
  original: '#ea580c', // dashed orange
  blockedRoad: '#dc2626', // solid red (drawn above all routes)
} as const;

/** Other candidate routes cycle through these colours — never blue, orange, or red. */
export const OTHER_ROUTE_COLORS = [
  '#7b2cbf', // purple
  '#0f766e', // teal
  '#c2255c', // pink
] as const;

export type RouteLineRole = 'recommended' | 'original' | 'other' | 'blocked';

export interface RouteLineStyle {
  role: RouteLineRole;
  color: string;
  weight: number;
  dashArray?: string;
  opacity: number;
  roleLabel: string;
}

export function otherRouteColorForIndex(otherIndex: number): string {
  const safe = ((otherIndex % OTHER_ROUTE_COLORS.length) + OTHER_ROUTE_COLORS.length) % OTHER_ROUTE_COLORS.length;
  return OTHER_ROUTE_COLORS[safe];
}

export function getRouteLineStyle(role: RouteLineRole, otherIndex = 0): RouteLineStyle {
  if (role === 'recommended') {
    return {
      role,
      color: MAP_ROUTE_COLORS.recommended,
      weight: 7,
      dashArray: undefined,
      opacity: 1,
      roleLabel: 'recommended',
    };
  }
  if (role === 'original') {
    return {
      role,
      color: MAP_ROUTE_COLORS.original,
      weight: 5,
      dashArray: '10 8',
      opacity: 0.9,
      roleLabel: 'original',
    };
  }
  if (role === 'blocked') {
    return {
      role,
      color: otherRouteColorForIndex(otherIndex),
      weight: 3,
      dashArray: '6 6',
      opacity: 0.65,
      roleLabel: 'other option (blocked)',
    };
  }
  return {
    role,
    color: otherRouteColorForIndex(otherIndex),
    weight: 3,
    dashArray: '6 6',
    opacity: 0.8,
    roleLabel: 'other option',
  };
}

export interface DrawnMapLegendItem {
  key: string;
  label: string;
  color: string;
  dashed: boolean;
  weight: number;
  role: RouteLineRole | 'blocked_road';
}

export function buildDrawnMapLegend(
  drawnRoutes: Array<{ key: string; service: string; role: RouteLineRole; color: string; dashed: boolean; weight: number }>,
  hasBlockedRoad: boolean,
): DrawnMapLegendItem[] {
  const items: DrawnMapLegendItem[] = drawnRoutes.map((r) => ({
    key: r.key,
    label:
      r.role === 'recommended'
        ? `${r.service} (recommended)`
        : r.role === 'original'
          ? `${r.service} (original)`
          : r.role === 'blocked'
            ? `${r.service} (other option, blocked)`
            : `${r.service} (other option)`,
    color: r.color,
    dashed: r.dashed,
    weight: r.weight,
    role: r.role,
  }));
  if (hasBlockedRoad) {
    items.push({
      key: 'blocked-road',
      label: 'Blocked road',
      color: MAP_ROUTE_COLORS.blockedRoad,
      dashed: false,
      weight: 6,
      role: 'blocked_road',
    });
  }
  return items;
}

/**
 * Stop dots take the colour of their route.
 * A stop shared by multiple drawn routes takes the recommended route's colour.
 */
export function getStopDotColor(
  stopName: string,
  recommendedStops: Set<string>,
  routeColorsByStop: Map<string, string[]>,
): string {
  if (recommendedStops.has(stopName)) {
    return MAP_ROUTE_COLORS.recommended;
  }
  const colors = routeColorsByStop.get(stopName);
  if (colors && colors.length > 0) {
    return colors[0];
  }
  return MAP_ROUTE_COLORS.recommended;
}

export interface CandidateLegendEntry {
  key: string;
  route: RouteService;
  color: string;
  dashed: boolean;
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
  dropoffLabel?: string;
  maxVisible?: number;
}

export function CandidateRouteLegend({
  entries,
  selectedKey,
  onSelect,
  dropoffLabel,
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
              <th scope="col">
                Buses to clear
                {dropoffLabel ? (
                  <span style={{ display: 'block', fontSize: '0.68rem', fontWeight: 400, color: '#475569' }}>
                    {dropoffLabel}
                  </span>
                ) : null}
              </th>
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
                        data-testid={`legend-swatch-${entry.key}`}
                        data-color={entry.color}
                        data-dashed={entry.dashed ? 'true' : 'false'}
                        style={{
                          display: 'inline-block',
                          width: '18px',
                          height: '0',
                          borderTop: `${entry.recommended ? 4 : 3}px ${entry.dashed ? 'dashed' : 'solid'} ${entry.color}`,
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
