import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BengaluruRoutes from './BengaluruRoutes';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BengaluruRoutes Recommended service panel uses C preview totals', () => {
  it('shows 72 boarded and 1 bus required (not 40 and 2) when C preview returns pct80 totals', async () => {
    const services = [
      {
        service: '210-ND',
        stops: ['Majestic', 'Jai Bheem Circle', 'Dest'],
        path: [
          [12.977, 77.571],
          [12.96, 77.59],
          [12.94, 77.61],
        ],
        km: 8.4,
      },
    ];
    const stopPoints = {
      Majestic: [[12.977, 77.571]],
      'Jai Bheem Circle': [[12.96, 77.59]],
      Dest: [[12.94, 77.61]],
    };

    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/bmtc-services.json') {
        return Promise.resolve(new Response(JSON.stringify(services), { status: 200 }));
      }
      if (url === '/bmtc-stop-points.json') {
        return Promise.resolve(new Response(JSON.stringify(stopPoints), { status: 200 }));
      }
      if (url === '/api/config') {
        return Promise.resolve(new Response(JSON.stringify({ capacity: 40, reserve: 3 }), { status: 200 }));
      }
      if (url === '/api/state') {
        return Promise.resolve(
          new Response(
            JSON.stringify({ buses: [{ id: 10, state: 'reserve', pending_route: -2 }] }),
            { status: 200 },
          ),
        );
      }
      if (url.startsWith('/api/traffic/flow')) {
        return Promise.resolve(new Response(JSON.stringify({ speed: 20, closed: false }), { status: 200 }));
      }
      if (url === '/api/linkedlist/route') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              source: 'c_linkedlist',
              size: 3,
              traversal: 'Majestic (head) → Jai Bheem Circle → Dest (tail) → NULL',
              nodes: [
                { index: 0, name: 'Majestic', is_head: true, is_tail: false, next: 'Jai Bheem Circle' },
                { index: 1, name: 'Jai Bheem Circle', is_head: false, is_tail: false, next: 'Dest' },
                { index: 2, name: 'Dest', is_head: false, is_tail: true, next: null },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url === '/api/dispatch/preview') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const isPct80 = body.dropoff_mode === 'pct80';
        const pickedUp = isPct80 ? 72 : 40;
        const required = isPct80 ? 1 : 2;
        const stillWaiting = isPct80 ? 0 : 32;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              simulated_preview: true,
              service: '210-ND',
              destination: 'Dest',
              stop_count: 3,
              dropoff_mode: body.dropoff_mode ?? 'none',
              capacity: 40,
              required,
              budget: 1,
              available_reserve: 3,
              assigned: 1,
              limiting_factor: isPct80 ? 'capacity' : 'budget',
              assigned_reason: 'ok',
              assigned_bus_ids: [10],
              buses: [],
              summary_stops: [
                { idx: 0, name: 'Majestic', initial_waiting: 40, total_got_off: 0, total_boarded: 40, still_waiting: 0 },
                { idx: 1, name: 'Jai Bheem Circle', initial_waiting: 32, total_got_off: isPct80 ? 32 : 0, total_boarded: isPct80 ? 32 : 0, still_waiting: stillWaiting },
                { idx: 2, name: 'Dest', initial_waiting: 0, total_got_off: 40, total_boarded: 0, still_waiting: 0 },
              ],
              totals: {
                waiting: 72,
                picked_up: pickedUp,
                delivered_to_b: 40,
                got_off_earlier: isPct80 ? 32 : 0,
                still_waiting: stillWaiting,
                balanced_demand: true,
                balanced_riders: true,
              },
            }),
            { status: 200 },
          ),
        );
      }
      if (url === '/api/planner/route') {
        return Promise.resolve(new Response(JSON.stringify({ best_index: 0, ranked: [] }), { status: 500 }));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<BengaluruRoutes />);

    await waitFor(() => {
      expect(screen.getByTestId('tile-boarded')).toHaveTextContent('40');
      expect(screen.getByTestId('tile-required')).toHaveTextContent('2');
    });

    fireEvent.change(screen.getByLabelText('Drop-off assumption'), { target: { value: 'pct80' } });

    await waitFor(() => {
      expect(screen.getByTestId('tile-boarded')).toHaveTextContent('72');
      expect(screen.getByTestId('tile-required')).toHaveTextContent('1');
      expect(screen.getByTestId('recommended-service-panel')).toHaveTextContent('72 board, 0 remain');
      expect(screen.getByTestId('recommended-service-panel')).toHaveTextContent('1 bus required');
      expect(screen.getByTestId('bus-allocation-summary')).toHaveTextContent('1 bus required');
    });
  });
});
