import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDrawnMapLegend,
  CandidateRouteLegend,
  getRouteLineStyle,
  getStopDotColor,
  MAP_ROUTE_COLORS,
  OTHER_ROUTE_COLORS,
  otherRouteColorForIndex,
  type CandidateLegendEntry,
} from './CandidateRouteLegend';

function makeEntry(overrides: Partial<CandidateLegendEntry> & { key: string; service: string }): CandidateLegendEntry {
  const recommended = overrides.recommended ?? false;
  const blocked = overrides.blocked ?? false;
  const style = getRouteLineStyle(
    recommended ? 'recommended' : blocked ? 'blocked' : 'other',
    Number(overrides.key) || 0,
  );
  return {
    key: overrides.key,
    route: {
      service: overrides.service,
      stops: ['A', 'C', 'B'],
      path: [
        [12.97, 77.59],
        [12.98, 77.60],
      ],
      km: overrides.km ?? 8.5,
    },
    color: overrides.color ?? style.color,
    dashed: overrides.dashed ?? Boolean(style.dashArray),
    estimatedMin: overrides.estimatedMin !== undefined ? overrides.estimatedMin : 20,
    km: overrides.km ?? 8.5,
    served: overrides.served ?? 40,
    waiting: overrides.waiting ?? 55,
    busesToClear: overrides.busesToClear ?? 2,
    recommended,
    blocked,
    assumedSpeed: overrides.assumedSpeed ?? false,
  };
}

describe('CandidateRouteLegend & shared route colours', () => {
  it('uses exact canonical colours and never assigns blue, orange, or red to other options', () => {
    expect(getRouteLineStyle('recommended')).toMatchObject({
      color: '#095db3',
      weight: 7,
      dashArray: undefined,
      roleLabel: 'recommended',
    });
    expect(getRouteLineStyle('original')).toMatchObject({
      color: '#ea580c',
      dashArray: '10 8',
      roleLabel: 'original',
    });
    expect(MAP_ROUTE_COLORS.blockedRoad).toBe('#dc2626');

    expect(OTHER_ROUTE_COLORS).toEqual(['#7b2cbf', '#0f766e', '#c2255c']);
    for (let i = 0; i < 6; i++) {
      const c = otherRouteColorForIndex(i);
      expect(c).not.toBe(MAP_ROUTE_COLORS.recommended);
      expect(c).not.toBe(MAP_ROUTE_COLORS.original);
      expect(c).not.toBe(MAP_ROUTE_COLORS.blockedRoad);
      expect(getRouteLineStyle('other', i).dashArray).toBe('6 6');
      expect(getRouteLineStyle('other', i).weight).toBe(3);
    }
  });

  it('builds map legend directly from drawn lines with exact matching colours and omits hidden lines', () => {
    const rec = getRouteLineStyle('recommended');
    const orig = getRouteLineStyle('original');
    const opt0 = getRouteLineStyle('other', 0);

    const withClosure = buildDrawnMapLegend(
      [
        { key: 'orig', service: '210-NP', role: 'original', color: orig.color, dashed: true, weight: orig.weight },
        { key: 'rec', service: '210-ND', role: 'recommended', color: rec.color, dashed: false, weight: rec.weight },
        { key: 'opt-0', service: '210-A', role: 'other', color: opt0.color, dashed: true, weight: opt0.weight },
      ],
      true,
    );
    expect(withClosure).toEqual([
      { key: 'orig', label: '210-NP (original)', color: '#ea580c', dashed: true, weight: 5, role: 'original' },
      { key: 'rec', label: '210-ND (recommended)', color: '#095db3', dashed: false, weight: 7, role: 'recommended' },
      { key: 'opt-0', label: '210-A (other option)', color: '#7b2cbf', dashed: true, weight: 3, role: 'other' },
      { key: 'blocked-road', label: 'Blocked road', color: '#dc2626', dashed: false, weight: 6, role: 'blocked_road' },
    ]);

    const noClosure = buildDrawnMapLegend(
      [
        { key: 'rec', service: '210-ND', role: 'recommended', color: rec.color, dashed: false, weight: rec.weight },
        { key: 'opt-0', service: '210-A', role: 'other', color: opt0.color, dashed: true, weight: opt0.weight },
      ],
      false,
    );
    expect(noClosure.some((item) => item.role === 'original')).toBe(false);
    expect(noClosure.some((item) => item.role === 'blocked_road')).toBe(false);
  });

  it('colours stop dots by their route and gives shared stops the recommended route colour', () => {
    const recommendedStops = new Set(['A', 'C', 'B']);
    const routeColorsByStop = new Map<string, string[]>([
      ['A', ['#7b2cbf', '#095db3']],
      ['C', ['#095db3']],
      ['D', ['#7b2cbf']],
    ]);
    expect(getStopDotColor('A', recommendedStops, routeColorsByStop)).toBe('#095db3');
    expect(getStopDotColor('C', recommendedStops, routeColorsByStop)).toBe('#095db3');
    expect(getStopDotColor('D', recommendedStops, routeColorsByStop)).toBe('#7b2cbf');
  });

  it('renders matching swatches in the candidate table and collapses beyond 4 entries', () => {
    const entries: CandidateLegendEntry[] = [
      makeEntry({ key: '0', service: 'Route-D', estimatedMin: 20, km: 7.2, served: 40, waiting: 42, busesToClear: 2, recommended: true }),
      makeEntry({ key: '1', service: 'Route-C', estimatedMin: 28, km: 9.8, served: 40, waiting: 55, busesToClear: 2, assumedSpeed: true }),
      makeEntry({ key: '2', service: 'Route-E', estimatedMin: 31, km: 10.1, served: 25, waiting: 25, busesToClear: 1 }),
      makeEntry({ key: '3', service: 'Route-F', estimatedMin: 35, km: 11.4, served: 10, waiting: 10, busesToClear: 1 }),
      makeEntry({ key: '4', service: 'Route-G', estimatedMin: 40, km: 12.0, served: 5, waiting: 5, busesToClear: 1 }),
    ];

    render(<CandidateRouteLegend entries={entries} selectedKey="0" onSelect={vi.fn()} />);

    expect(screen.getByTestId('legend-swatch-0')).toHaveAttribute('data-color', '#095db3');
    expect(screen.getByTestId('legend-swatch-0')).toHaveAttribute('data-dashed', 'false');
    expect(screen.getByTestId('legend-swatch-1')).toHaveAttribute('data-color', otherRouteColorForIndex(1));
    expect(screen.getByTestId('legend-swatch-1')).toHaveAttribute('data-dashed', 'true');

    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText('40 of 42')).toBeInTheDocument();
    expect(screen.getByText('40 of 55')).toBeInTheDocument();
    expect(screen.getByText('estimated, no live traffic')).toBeInTheDocument();
    expect(screen.queryByText('Route-G')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show all 5 candidates' }));
    expect(screen.getByText('Route-G')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show top 4' })).toBeInTheDocument();
  });

  it('calls onSelect when clicking a route row and marks the active row', () => {
    const onSelect = vi.fn();
    const entries = [
      makeEntry({ key: '0', service: 'Route-D', recommended: true }),
      makeEntry({ key: '1', service: 'Route-C' }),
    ];

    render(<CandidateRouteLegend entries={entries} selectedKey="1" onSelect={onSelect} />);

    const row1 = screen.getByTestId('legend-row-1');
    expect(row1).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('legend-row-0')).toHaveAttribute('data-selected', 'false');

    fireEvent.click(screen.getByRole('button', { name: /Route-C/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].route.service).toBe('Route-C');
  });

  it('marks blocked routes with a Blocked label, dashed swatch, and 0 pickups', () => {
    const entries = [
      makeEntry({ key: '0', service: 'Route-D', recommended: true }),
      makeEntry({ key: '1', service: 'Route-Blocked', blocked: true, waiting: 55, served: 0, estimatedMin: null }),
    ];

    render(<CandidateRouteLegend entries={entries} selectedKey="0" onSelect={vi.fn()} />);

    const blockedRow = screen.getByTestId('legend-row-1');
    expect(blockedRow).toHaveAttribute('data-blocked', 'true');
    expect(screen.getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByText('0 of 55')).toBeInTheDocument();
  });
});
