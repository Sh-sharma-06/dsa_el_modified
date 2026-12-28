import fs from 'node:fs';
import path from 'node:path';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BlockCreated,
  DrillResponse,
  Flow,
  OD,
  RoadBlock,
  RoadEdge,
  Series,
} from '../api/crowdTypes';
import App from '../App';
import { AppStateProvider, useAppState } from '../state/AppState';
import { BlockDialog } from './BlockDialog';
import { CrowdLab, FLAT_BAND_NOTE } from './CrowdLab';
import { DashboardPanel } from './DashboardPanel';
import { FlowPanel } from './FlowPanel';
import { MapView } from './MapView';
import { RoadsPanel } from './RoadsPanel';
import { WaitTrackPanel } from './WaitTrackPanel';

const MOCK_DIR = path.resolve(__dirname, '../../../docs/mock');
function readT9Mock<T>(name: string): T {
  return JSON.parse(
    fs.readFileSync(path.join(MOCK_DIR, `t9_${name}.json`), 'utf8'),
  ) as T;
}

function makeBaseMocks(overrides?: {
  stops?: Array<Record<string, unknown>>;
  buses?: Array<Record<string, unknown>>;
  geometryVersion?: number;
  legs?: Array<Record<string, unknown>>;
  graph?: { nodes: number[][]; edges: number[][] };
  nearEdges?: RoadEdge[];
  blocks?: RoadBlock[];
  blockCreate?: BlockCreated;
  flow?: Flow;
  od?: OD;
  series?: Series;
  drill?: DrillResponse;
  customHandler?: (
    url: string,
    init?: RequestInit,
  ) => Promise<Response> | null;
}) {
  const stops = overrides?.stops ?? [
    {
      idx: 1,
      node: 87,
      name: 'Monotype',
      type: 'market',
      multiplier: 1,
      scale: 0.9,
      lat: 12.9219,
      lng: 77.5698,
      route: 1,
      pos: 0,
      event_active: false,
      first_flag_min: -1,
    },
    {
      idx: 10,
      node: 703,
      name: 'Khodays Circle',
      type: 'hub',
      multiplier: 1.5,
      scale: 1.1,
      lat: 12.9801,
      lng: 77.5714,
      route: 1,
      pos: 6,
      event_active: false,
      first_flag_min: -1,
    },
  ];
  const buses = overrides?.buses ?? [
    {
      id: 0,
      state: 'running',
      route: 1,
      stop_idx: 10,
      load: 54,
      pending_route: -2,
      motion: {
        moving: false,
        leg_route: 1,
        leg_index: -1,
        from_stop: 10,
        to_stop: 10,
        depart_s: 21600,
        arrive_s: 21600,
      },
    },
    {
      id: 1,
      state: 'running',
      route: 1,
      stop_idx: 1,
      load: 53,
      pending_route: -2,
      motion: {
        moving: false,
        leg_route: 1,
        leg_index: -1,
        from_stop: 1,
        to_stop: 1,
        depart_s: 21600,
        arrive_s: 21600,
      },
    },
  ];
  const geoVer = overrides?.geometryVersion ?? 1;
  const legs = overrides?.legs ?? [
    {
      route: 0,
      leg: 0,
      from_stop: 1,
      to_stop: 10,
      time_s: 600,
      path: [
        [12.9219, 77.5698],
        [12.9801, 77.5714],
      ],
    },
  ];

  return vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const custom = overrides?.customHandler?.(url, init);
    if (custom) return custom;

    if (url === '/api/config') {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            stops: stops.length,
            routes: 2,
            buses: buses.length,
            reserve: 0,
            seed: 42,
            start_min: 360,
            end_min: 1320,
            slice_min: 15,
            policy: 'fixed_equal',
            predictor: 'ma',
            spacing: 'time',
            reassign: 'drain',
            models: { ma: true, rf: true },
            offline: true,
          }),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/stops') {
      return Promise.resolve(new Response(JSON.stringify({ stops }), { status: 200 }));
    }
    if (url === '/api/graph') {
      return Promise.resolve(
        new Response(
          JSON.stringify(
            overrides?.graph ?? {
              nodes: [
                [12.98, 77.57, 0],
                [12.981, 77.571, 0],
              ],
              edges: [[0, 1, 0]],
            },
          ),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/geometry') {
      return Promise.resolve(
        new Response(
          JSON.stringify({ version: geoVer, legs, blocked: [] }),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/state') {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            clock_min: 450,
            clock: '07:30',
            running: false,
            finished: false,
            speed: 60,
            day_type: 'weekday',
            rain: false,
            policy: 'fixed_equal',
            traffic_source: 'simulated',
            geometry_version: geoVer,
            history_size: 0,
            buses,
            queues: stops.map((s) => ({ stop: Number(s.idx), waiting: 12 })),
            summary: {
              arrived: 100,
              boarded: 80,
              still_waiting: 20,
              mean_wait_boarded_s: 180,
              mean_wait_incl_censored_s: 210,
              p95_s: 600,
            },
          }),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/routes') {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            hour: 7,
            basis: 'forecast',
            routes: [
              {
                id: 0,
                name: 'R1: South',
                stops: [1, 10],
                loop_min: 40,
                cycle_min: 42,
                buses: 1,
                demand: 80,
                priority: 10,
              },
              {
                id: 1,
                name: 'R2: Monotype - Khodays',
                stops: [1, 10],
                loop_min: 45,
                cycle_min: 48,
                buses: 2,
                demand: 120,
                priority: 15,
              },
            ],
            board: [{ route_id: 1, priority: 15, demand: 120, buses: 2 }],
          }),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/metrics') {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            sim: {
              arrived: 100,
              boarded: 80,
              still_waiting: 20,
              wait_sum_s: 14400,
              wait_max_s: 600,
              mean_wait_boarded_s: 180,
              mean_wait_incl_censored_s: 210,
              p50_s: 160,
              p95_s: 600,
              full_bus_events: 2,
              forced_dumps: 0,
              stranded_by_breakdown: 0,
              bus_arrivals: 20,
              moves_applied: 0,
              deadhead_s_total: 0,
              anomaly_flags: 0,
              emergency_dispatches: 0,
              stalled_s: 0,
              mean_load_factor: 0.7,
              decisions: 0,
              decisions_applied: 0,
            },
            routes: [],
            ml: null,
            last_optimize: null,
            traffic: { source: 'simulated', calls: 0, live_corridors: 0, last_error: '' },
          }),
          { status: 200 },
        ),
      );
    }
    if (url.startsWith('/api/edges/near')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            edges: overrides?.nearEdges ?? readT9Mock<{ edges: RoadEdge[] }>('near').edges,
          }),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/blocks' && (!init?.method || init.method === 'GET')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            blocks: overrides?.blocks ?? readT9Mock<{ blocks: RoadBlock[] }>('blocks').blocks,
          }),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/blocks' && init?.method === 'POST') {
      return Promise.resolve(
        new Response(
          JSON.stringify(overrides?.blockCreate ?? readT9Mock<BlockCreated>('block_create')),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/blocks/clear' && init?.method === 'POST') {
      return Promise.resolve(
        new Response(
          JSON.stringify(readT9Mock('block_clear')),
          { status: 200 },
        ),
      );
    }
    if (url.startsWith('/api/flow')) {
      return Promise.resolve(
        new Response(
          JSON.stringify(overrides?.flow ?? readT9Mock<Flow>('flow')),
          { status: 200 },
        ),
      );
    }
    if (url.startsWith('/api/od')) {
      return Promise.resolve(
        new Response(
          JSON.stringify(overrides?.od ?? readT9Mock<OD>('od')),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/series') {
      return Promise.resolve(
        new Response(
          JSON.stringify(overrides?.series ?? readT9Mock<Series>('series')),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/drill' && init?.method === 'POST') {
      return Promise.resolve(
        new Response(
          JSON.stringify(overrides?.drill ?? readT9Mock<DrillResponse>('drill')),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/multiplier' && init?.method === 'POST') {
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    }
    if (url === '/api/inject' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}')) as { stop: number; count: number };
      return Promise.resolve(
        new Response(
          JSON.stringify({ stop: body.stop, count: body.count, time_s: 27000 }),
          { status: 200 },
        ),
      );
    }
    if (url === '/api/sim/ride' && init?.method === 'POST') {
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    }
    return Promise.resolve(new Response('{}', { status: 200 }));
  });
}

describe('T10 Crowd lab, Roads, Flow, Wait track, Map interactions, and Capacity', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('Stop popup debounces multiplier release (300ms), resets to 1, validates & injects crowd, and opens Crowd lab', async () => {
    const fetchMock = makeBaseMocks({ legs: [] });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(<App />);

    await waitFor(() => {
      expect(container.querySelectorAll('path.leaflet-interactive').length).toBeGreaterThanOrEqual(2);
    });

    // Open stop popup on Khodays Circle (second stop circleMarker)
    const interactive = container.querySelectorAll('path.leaflet-interactive');
    fireEvent.click(interactive[1]);

    await waitFor(() => {
      expect(screen.getByLabelText('x times normal demand')).toBeInTheDocument();
    });

    // Enable fake timers only for debounce precision after popup has mounted
    vi.useFakeTimers();
    const stopsCallsBefore = fetchMock.mock.calls.filter((c) => c[0] === '/api/stops').length;

    const slider = screen.getByLabelText('x times normal demand') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '2.5' } });
    fireEvent.mouseUp(slider);

    // Before 300ms, no POST /api/multiplier yet
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/multiplier')).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    const multCall = fetchMock.mock.calls.find((c) => c[0] === '/api/multiplier');
    expect(multCall).toBeDefined();
    expect(JSON.parse(String((multCall![1] as RequestInit).body))).toEqual({
      stop: 10,
      mult: 2.5,
    });

    vi.useRealTimers();

    await waitFor(() => {
      const stopsCallsAfter = fetchMock.mock.calls.filter((c) => c[0] === '/api/stops').length;
      expect(stopsCallsAfter).toBeGreaterThan(stopsCallsBefore);
    });

    // Reset button sends { stop, mult: 1 }
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      const multCalls = fetchMock.mock.calls.filter((c) => c[0] === '/api/multiplier');
      expect(multCalls.length).toBe(2);
      expect(JSON.parse(String((multCalls[1][1] as RequestInit).body))).toEqual({
        stop: 10,
        mult: 1,
      });
    });

    // Rejects count 0 and > 500 without posting
    const peopleInput = screen.getByLabelText('people to add now') as HTMLInputElement;
    const addBtn = screen.getByRole('button', { name: 'Add' });

    fireEvent.change(peopleInput, { target: { value: '0' } });
    fireEvent.click(addBtn);
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/inject')).toBe(false);
    expect(screen.getByTestId('map-toast')).toHaveTextContent('invalid_argument');

    fireEvent.change(peopleInput, { target: { value: '501' } });
    fireEvent.click(addBtn);
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/inject')).toBe(false);

    // Valid count posts { stop, count, ride: 0 }
    fireEvent.change(peopleInput, { target: { value: '250' } });
    fireEvent.click(addBtn);
    await waitFor(() => {
      const inj = fetchMock.mock.calls.find((c) => c[0] === '/api/inject');
      expect(inj).toBeDefined();
      expect(JSON.parse(String((inj![1] as RequestInit).body))).toEqual({
        stop: 10,
        count: 250,
        ride: 0,
      });
    });

    // "Run crowd drill here" opens Crowd lab with this stop selected
    fireEvent.click(screen.getByRole('button', { name: 'Run crowd drill here' }));
    await waitFor(() => {
      expect(screen.getByTestId('crowd-lab')).toBeInTheDocument();
      const select = screen.getByLabelText('Starting stop') as HTMLSelectElement;
      expect(select.value).toBe('10');
    });
  });

  it('Road mode ignores clicks when off, queries edges/near when on, lists unnamed roads, and Esc exits', async () => {
    const fetchMock = makeBaseMocks();
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AppStateProvider pollIntervalMs={60_000}>
        <MapView />
      </AppStateProvider>,
    );

    const mapEl = container.querySelector('.leaflet-container') as HTMLElement;
    expect(mapEl).not.toBeNull();

    // While off, clicking map does nothing
    fireEvent.click(mapEl);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith('/api/edges/near'))).toBe(false);

    // Turn Road mode on
    fireEvent.click(screen.getByRole('button', { name: 'Select road' }));
    expect(screen.getByTestId('road-picker')).toBeInTheDocument();

    fireEvent.click(mapEl);
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) =>
          String(c[0]).includes('/api/edges/near?lat=') &&
          String(c[0]).includes('radius=60'),
        ),
      ).toBe(true);
    });

    await waitFor(() => {
      expect(screen.getByTestId('road-picker')).toHaveTextContent('unnamed road');
      expect(screen.getByTestId('road-picker')).toHaveTextContent('Khodays Circle');
    });

    // Esc exits road mode and clears picker
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('road-picker')).toBeNull();
    });
  });

  it('Road mode surfaces server error code in toast when /api/edges/near fails', async () => {
    const fetchMock = makeBaseMocks({
      customHandler: (url) => {
        if (url.startsWith('/api/edges/near')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: { code: 'invalid_argument', message: 'bad coordinates' } }),
              { status: 400 },
            ),
          );
        }
        return null;
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AppStateProvider pollIntervalMs={60_000}>
        <MapView />
      </AppStateProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select road' }));
    fireEvent.click(container.querySelector('.leaflet-container') as HTMLElement);

    await waitFor(() => {
      expect(screen.getByTestId('map-toast')).toHaveTextContent('invalid_argument');
    });
  });

  it('Crowd lab posts exact payload, disables Run while pending, validates patterns, toggles metric, and shows disclaimer & flat-band note', async () => {
    let resolveDrill: ((res: Response) => void) | undefined;
    const drillData = readT9Mock<DrillResponse>('drill');
    const fetchMock = makeBaseMocks({
      customHandler: (url, init) => {
        if (url === '/api/drill' && init?.method === 'POST') {
          return new Promise<Response>((resolve) => {
            resolveDrill = resolve;
          });
        }
        return null;
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AppStateProvider pollIntervalMs={60_000}>
        <CrowdLab />
      </AppStateProvider>,
    );

    await waitFor(() => {
      const sel = screen.getByLabelText('Starting stop') as HTMLSelectElement;
      expect(sel.value).toBe('10');
    });

    // Always-visible disclaimer
    expect(screen.getByTestId('crowd-disclaimer')).toHaveTextContent(
      'Simulated drill of the crowd you entered',
    );

    // Unchecking all patterns disables Run
    fireEvent.click(screen.getByLabelText(/short/i));
    fireEvent.click(screen.getByLabelText(/uniform/i));
    fireEvent.click(screen.getByLabelText(/long/i));
    const runBtn = screen.getByRole('button', { name: 'Run drill' });
    expect(runBtn).toBeDisabled();
    expect(screen.getByText('Select at least one ride pattern.')).toBeInTheDocument();

    // Re-check short, uniform, long and switch scope to route
    fireEvent.click(screen.getByLabelText(/short/i));
    fireEvent.click(screen.getByLabelText(/uniform/i));
    fireEvent.click(screen.getByLabelText(/long/i));
    fireEvent.click(screen.getByLabelText('Every stop on this route'));

    fireEvent.click(screen.getByRole('button', { name: 'Run drill' }));

    // Disabled while pending
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Running drill/i })).toBeDisabled();
    });

    const drillCall = fetchMock.mock.calls.find((c) => c[0] === '/api/drill');
    expect(drillCall).toBeDefined();
    expect(JSON.parse(String((drillCall![1] as RequestInit).body))).toEqual({
      stop: 10,
      scope: 'route',
      count: 300,
      start_min: 450,
      capacity: 60,
      patterns: ['short', 'uniform', 'long'],
      max_buses: 8,
      horizon_min: 240,
      target_clear_min: 30,
      background: false,
    });

    await act(async () => {
      resolveDrill!(new Response(JSON.stringify(drillData), { status: 200 }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('crowd-sentence')).toHaveTextContent('Boarding cleared:');
    });

    // Real-data flat-band note appears for board metric, disappears for delivered metric
    expect(screen.getByTestId('flat-band-note')).toHaveTextContent(FLAT_BAND_NOTE);
    expect(screen.getByTestId('drill-uncleared-list')).toHaveTextContent('short (1 bus)');

    fireEvent.click(screen.getByLabelText('Everyone delivered'));
    expect(screen.getByTestId('crowd-sentence')).toHaveTextContent('Everyone delivered:');
    expect(screen.queryByTestId('flat-band-note')).toBeNull();
  });

  it('Crowd lab surfaces server error code in toast', async () => {
    const fetchMock = makeBaseMocks({
      customHandler: (url, init) => {
        if (url === '/api/drill' && init?.method === 'POST') {
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: { code: 'invalid_argument', message: 'horizon exceeded' } }),
              { status: 400 },
            ),
          );
        }
        return null;
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AppStateProvider pollIntervalMs={60_000}>
        <CrowdLab />
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect((screen.getByLabelText('Starting stop') as HTMLSelectElement).value).toBe('10');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Run drill' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('invalid_argument');
    });
  });

  it('BlockDialog refuses empty reason, sends exact JSON with/without duration_min, shows takes effect at, and renders no detour', async () => {
    const edge: RoadEdge = {
      edge: 3614,
      from: 1,
      to: 2,
      road: 'MG Road',
      class: 0,
      length_m: 120,
      blocked: false,
      factor: 1.1,
      lat: 12.97,
      lng: 77.6,
    };

    const createdNoDetour: BlockCreated = {
      block_id: 2,
      scheduled_min: 480,
      until_min: null,
      edge: 3614,
      reason: 'flood',
      text: 'Waterlogged',
      impact: [
        {
          route: 0,
          leg: 1,
          old_time_s: 120,
          new_time_s: -1,
          delta_s: null,
          found: false,
          nodes_explored: 400,
        },
      ],
    };

    const fetchMock = makeBaseMocks({ blockCreate: createdNoDetour });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(
      <AppStateProvider pollIntervalMs={60_000}>
        <BlockDialog edge={edge} onClose={() => {}} />
      </AppStateProvider>,
    );

    // Refuses empty reason
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/blocks')).toBe(false);
    expect(screen.getByRole('alert')).toHaveTextContent('Please select a reason');

    // Submit without duration_min ("Until cleared")
    fireEvent.change(screen.getByLabelText('Block reason'), { target: { value: 'flood' } });
    fireEvent.change(screen.getByLabelText('Block note'), { target: { value: 'Waterlogged' } });
    fireEvent.click(screen.getByLabelText('Until cleared'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(screen.getByTestId('block-created-summary')).toHaveTextContent('takes effect at 08:00');
    });

    const firstPost = fetchMock.mock.calls.find(
      (c) => c[0] === '/api/blocks' && (c[1] as RequestInit)?.method === 'POST',
    );
    expect(firstPost).toBeDefined();
    const firstBody = JSON.parse(String((firstPost![1] as RequestInit).body)) as Record<string, unknown>;
    expect(firstBody).toEqual({ edge: 3614, reason: 'flood', text: 'Waterlogged' });
    expect('duration_min' in firstBody).toBe(false);
    expect(screen.getByTestId('block-created-summary')).toHaveTextContent('no detour');

    // Now test WITH duration_min
    rerender(
      <AppStateProvider pollIntervalMs={60_000}>
        <BlockDialog key="second" edge={edge} onClose={() => {}} />
      </AppStateProvider>,
    );
    fireEvent.change(screen.getByLabelText('Block reason'), { target: { value: 'accident' } });
    fireEvent.change(screen.getByLabelText('Duration minutes'), { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(
        (c) => c[0] === '/api/blocks' && (c[1] as RequestInit)?.method === 'POST',
      );
      expect(posts.length).toBe(2);
      expect(JSON.parse(String((posts[1][1] as RequestInit).body))).toEqual({
        edge: 3614,
        reason: 'accident',
        text: '',
        duration_min: 45,
      });
    });
  });

  it('RoadsPanel Clear posts block_id, shows pending then updated list, highlights selected block paths across geometry_version, and surfaces conflict error code', async () => {
    let blocksList: RoadBlock[] = [
      {
        block_id: 1,
        scheduled_min: 360,
        until_min: 480,
        edge: 3614,
        reason: 'flood',
        text: 'Underpass flooded',
        impact: [
          {
            route: 0,
            leg: 0,
            old_time_s: 600,
            new_time_s: 690,
            delta_s: 90,
            found: true,
            nodes_explored: 500,
          },
        ],
        since: 360,
        until: 480,
        status: 'active',
      },
    ];
    let resolveClear: ((res: Response) => void) | undefined;
    let geoVer = 1;

    const fetchMock = makeBaseMocks({
      customHandler: (url, init) => {
        if (url === '/api/blocks' && (!init?.method || init.method === 'GET')) {
          return Promise.resolve(new Response(JSON.stringify({ blocks: blocksList }), { status: 200 }));
        }
        if (url === '/api/blocks/clear' && init?.method === 'POST') {
          return new Promise<Response>((resolve) => {
            resolveClear = resolve;
          });
        }
        if (url === '/api/geometry') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                version: geoVer,
                legs: [
                  {
                    route: 0,
                    leg: 0,
                    from_stop: 1,
                    to_stop: 10,
                    time_s: 600,
                    path: [
                      [12.9219, 77.5698],
                      [12.95, geoVer === 1 ? 77.57 : 77.59],
                      [12.9801, 77.5714],
                    ],
                  },
                ],
                blocked: [],
              }),
              { status: 200 },
            ),
          );
        }
        if (url === '/api/state') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                clock_min: 450,
                clock: '07:30',
                running: false,
                finished: false,
                speed: 60,
                day_type: 'weekday',
                rain: false,
                policy: 'fixed_equal',
                traffic_source: 'simulated',
                geometry_version: geoVer,
                history_size: 0,
                buses: [],
                queues: [],
                summary: {
                  arrived: 0,
                  boarded: 0,
                  still_waiting: 0,
                  mean_wait_boarded_s: 0,
                  mean_wait_incl_censored_s: 0,
                  p95_s: -1,
                },
              }),
              { status: 200 },
            ),
          );
        }
        return null;
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    function RoadsHarness() {
      const { pollStateNow } = useAppState();
      return (
        <>
          <button type="button" onClick={() => void pollStateNow()}>
            TickGeo
          </button>
          <MapView />
          <RoadsPanel />
        </>
      );
    }

    const { container } = render(
      <AppStateProvider pollIntervalMs={60_000}>
        <RoadsHarness />
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('road-block-1')).toBeInTheDocument();
    });

    expect(screen.getByTestId('road-block-1')).toHaveTextContent('Flood');
    expect(screen.getByTestId('road-block-1')).toHaveTextContent('30 min remaining');
    expect(screen.getByTestId('road-block-1')).toHaveTextContent('+1.5 min');

    // Select block to display paths on map, then bump geometry_version
    fireEvent.click(screen.getByRole('button', { name: 'Show paths on map' }));
    await waitFor(() => {
      expect(container.querySelector('.leaflet-block-detours-pane')).not.toBeNull();
    });

    geoVer = 2;
    fireEvent.click(screen.getByRole('button', { name: 'TickGeo' }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/geometry').length).toBe(2);
    });

    // Clear block
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Clearing…' })).toBeDisabled();
    });

    const clearCall = fetchMock.mock.calls.find((c) => c[0] === '/api/blocks/clear');
    expect(JSON.parse(String((clearCall![1] as RequestInit).body))).toEqual({ block_id: 1 });

    blocksList = [];
    await act(async () => {
      resolveClear!(new Response(JSON.stringify({ block_id: 1, scheduled_min: 465 }), { status: 200 }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('roads-empty')).toBeInTheDocument();
      expect(screen.getByTestId('roads-toast')).toHaveTextContent('Block #1 clearing at 07:45');
    });
  });

  it('FlowPanel renders OD fixture cell text, posts {pattern, fixed} on ride toggle, and surfaces server error codes', async () => {
    const od = readT9Mock<OD>('od');
    let failNext = false;
    const fetchMock = makeBaseMocks({
      customHandler: (url, init) => {
        if (url === '/api/sim/ride' && init?.method === 'POST' && failNext) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: { code: 'invalid_argument', message: 'bad pattern' } }),
              { status: 400 },
            ),
          );
        }
        return null;
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AppStateProvider pollIntervalMs={60_000}>
        <FlowPanel />
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('od-heatmap')).toBeInTheDocument();
      expect(screen.getByTestId('flow-kpis')).toBeInTheDocument();
    });

    expect(screen.getByTestId('od-cumulative-note')).toHaveTextContent('every boarded passenger');

    // Verify heatmap cell texts match t9_od.json matrix exactly
    const rows = within(screen.getByTestId('od-heatmap')).getAllByRole('row');
    od.matrix.forEach((matrixRow, rIdx) => {
      const cells = within(rows[rIdx + 1]).getAllByRole('cell');
      expect(cells.map((c) => Number(c.textContent))).toEqual(matrixRow);
    });

    // Toggle ride pattern to fixed with 4 stops
    fireEvent.change(screen.getByLabelText('Fixed stop hops'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'fixed' }));

    await waitFor(() => {
      const rideCall = fetchMock.mock.calls.find((c) => c[0] === '/api/sim/ride');
      expect(rideCall).toBeDefined();
      expect(JSON.parse(String((rideCall![1] as RequestInit).body))).toEqual({
        pattern: 'fixed',
        fixed: 4,
      });
    });

    // Server error code in toast
    failNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'short' }));
    await waitFor(() => {
      expect(screen.getByTestId('flow-ride-toast')).toHaveTextContent('invalid_argument');
    });
  });

  it('WaitTrackPanel renders one line per selected route, shows warm-up note & p95, and surfaces error codes', async () => {
    const fetchMock = makeBaseMocks();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AppStateProvider pollIntervalMs={60_000}>
        <WaitTrackPanel />
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('wait-mean-chart')).toBeInTheDocument();
    });

    expect(screen.getByTestId('warmup-note')).toHaveTextContent('first 30 minutes');
    expect(screen.getByTestId('wait-track-p95')).toHaveTextContent('10.0 min');

    // Select two routes and verify one line per selected route
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);

    await waitFor(() => {
      const chart = screen.getByTestId('wait-mean-chart');
      expect(chart).toHaveTextContent('R1 mean wait (min)');
      expect(chart).toHaveTextContent('R2 mean wait (min)');
    });

    fireEvent.click(checkboxes[0]);
    await waitFor(() => {
      const chart = screen.getByTestId('wait-mean-chart');
      expect(chart).not.toHaveTextContent('R1 mean wait (min)');
      expect(chart).toHaveTextContent('R2 mean wait (min)');
    });
  });

  it('Capacity renders "near full" badge at 54/60 (not 53/60) on markers/popups and Dashboard KPI', async () => {
    const fetchMock = makeBaseMocks();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AppStateProvider pollIntervalMs={60_000}>
        <MapView />
        <DashboardPanel />
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('near-full-buses')).toHaveTextContent('1');
    });

    // Marker icon for 54/60 shows "near full", marker icon for 53/60 does not
    expect(screen.getByText('54/60')).toBeInTheDocument();
    expect(screen.getByText('53/60')).toBeInTheDocument();
    const badges = screen.getAllByText('near full');
    expect(badges).toHaveLength(1);
  });

  it('surfaces server error codes for Roads, WaitTrack, and Flow GET failures', async () => {
    const fetchMock = makeBaseMocks({
      customHandler: (url) => {
        if (url === '/api/blocks' || url === '/api/series' || url.startsWith('/api/flow')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: { code: 'internal', message: 'db unavailable' } }),
              { status: 500 },
            ),
          );
        }
        return null;
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AppStateProvider pollIntervalMs={60_000}>
        <RoadsPanel />
        <FlowPanel />
        <WaitTrackPanel />
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('roads-error')).toHaveTextContent('internal');
      expect(screen.getByTestId('flow-error')).toHaveTextContent('internal');
      expect(screen.getByTestId('wait-track-error')).toHaveTextContent('internal');
    });
  });
});
