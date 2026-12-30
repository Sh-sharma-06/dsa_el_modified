import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  CandidateRouteLegend,
  routeColorForIndex,
  type CandidateLegendEntry,
} from './CandidateRouteLegend';

function makeEntry(overrides: Partial<CandidateLegendEntry> & { key: string; service: string }): CandidateLegendEntry {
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
    color: overrides.color ?? routeColorForIndex(Number(overrides.key) || 0),
    estimatedMin: overrides.estimatedMin !== undefined ? overrides.estimatedMin : 20,
    km: overrides.km ?? 8.5,
    served: overrides.served ?? 40,
    waiting: overrides.waiting ?? 55,
    busesToClear: overrides.busesToClear ?? 2,
    recommended: overrides.recommended ?? false,
    blocked: overrides.blocked ?? false,
    assumedSpeed: overrides.assumedSpeed ?? false,
  };
}

describe('CandidateRouteLegend (Task 3)', () => {
  it('renders columns, Recommended badge, assumed-speed label, and collapses beyond 4 entries', () => {
    const entries: CandidateLegendEntry[] = [
      makeEntry({ key: '0', service: 'Route-D', estimatedMin: 20, km: 7.2, served: 40, waiting: 42, busesToClear: 2, recommended: true }),
      makeEntry({ key: '1', service: 'Route-C', estimatedMin: 28, km: 9.8, served: 40, waiting: 55, busesToClear: 2, assumedSpeed: true }),
      makeEntry({ key: '2', service: 'Route-E', estimatedMin: 31, km: 10.1, served: 25, waiting: 25, busesToClear: 1 }),
      makeEntry({ key: '3', service: 'Route-F', estimatedMin: 35, km: 11.4, served: 10, waiting: 10, busesToClear: 1 }),
      makeEntry({ key: '4', service: 'Route-G', estimatedMin: 40, km: 12.0, served: 5, waiting: 5, busesToClear: 1 }),
    ];

    render(
      <CandidateRouteLegend
        entries={entries}
        selectedKey="0"
        onSelect={vi.fn()}
      />,
    );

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

    render(
      <CandidateRouteLegend
        entries={entries}
        selectedKey="1"
        onSelect={onSelect}
      />,
    );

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

    render(
      <CandidateRouteLegend
        entries={entries}
        selectedKey="0"
        onSelect={vi.fn()}
      />,
    );

    const blockedRow = screen.getByTestId('legend-row-1');
    expect(blockedRow).toHaveAttribute('data-blocked', 'true');
    expect(screen.getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByText('0 of 55')).toBeInTheDocument();
  });
});
