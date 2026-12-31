import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DEMO_BURST_COUNT } from './DemoModeButton';
import { SpareBusRecommendation } from './SpareBusRecommendation';

vi.mock('../state/AppState', () => ({
  useAppState: () => ({
    config: { capacity: 40 },
    routes: { routes: [{ id: 0, name: 'Route 0', stops: [0, 1] }] },
    metrics: { routes: [] },
    state: {
      geometry_version: 1,
      clock_min: 360,
      buses: [
        // 6 completely empty 40-seat running buses = 240 free seats on Route 0
        { id: 0, state: 'running', route: 0, load: 0, capacity: 40, pending_route: -2, stop_idx: 0 },
        { id: 1, state: 'running', route: 0, load: 0, capacity: 40, pending_route: -2, stop_idx: 0 },
        { id: 2, state: 'running', route: 0, load: 0, capacity: 40, pending_route: -2, stop_idx: 0 },
        { id: 3, state: 'running', route: 0, load: 0, capacity: 40, pending_route: -2, stop_idx: 0 },
        { id: 4, state: 'running', route: 0, load: 0, capacity: 40, pending_route: -2, stop_idx: 0 },
        { id: 5, state: 'running', route: 0, load: 0, capacity: 40, pending_route: -2, stop_idx: 0 },
        { id: 6, state: 'reserve', route: -1, load: 0, capacity: 40, pending_route: -2, stop_idx: 0 },
      ],
      queues: [{ stop: 0, waiting: DEMO_BURST_COUNT }, { stop: 1, waiting: 0 }],
    },
  }),
}));

vi.mock('../api/client', () => ({
  postJson: async () => ({ astar: { found: true, time_s: 120 } }),
}));

describe('DEMO_BURST_COUNT shortage check', () => {
  it('creates a real shortage on a 6-bus 40-seat route and triggers a spare-bus recommendation', async () => {
    const freeSeatsAt40 = 6 * 40;
    const freeSeatsAt60 = 6 * 60;
    expect(DEMO_BURST_COUNT).toBeGreaterThan(freeSeatsAt40);
    expect(DEMO_BURST_COUNT).toBeGreaterThan(freeSeatsAt60);

    render(<SpareBusRecommendation />);
    expect(
      await screen.findByText('Route 0 could pick up 40 extra passengers with one 40-seat bus.'),
    ).toBeVisible();
  });
});
