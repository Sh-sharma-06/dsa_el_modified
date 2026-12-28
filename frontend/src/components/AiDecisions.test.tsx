import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DecisionCard, MoveReasons, NowcastPanel } from './AiDecisions';
import { ApiError } from '../api/client';
import { decisionContract } from '../api/decisionContract.mjs';
import type { Decision, Move, Nowcast } from '../api/decisionTypes';
import {
  deltaLabel,
  improvementLabel,
  moveSentence,
  multiplierLabel,
  nowcastBarRows,
  outcomeLabel,
  priority,
  replayGreedy,
} from '../lib/decision';
import { fleetCapacity, isNearFull } from '../lib/capacity';
import { CrowdLab } from './CrowdLab';
import { ControlPanel } from './ControlPanel';
import { AppStateProvider } from '../state/AppState';

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(
      resolve(__dirname, '../../../docs/mock', name + '.json'),
      'utf8',
    ),
  );
}
const decision =
  fixture<Extract<Decision, { available: true }>>('t8b_decision');
const nowcast = fixture<Nowcast>('t8b_nowcast');
const moves = fixture<{ moves: Move[] }>('t8b_moves').moves;
const m: Move = {
  ...moves[0],
  time_min: 545,
  bus: 7,
  from_route: 1,
  to_route: 3,
  entry_stop_name: 'Name',
  deadhead_s: 366,
  astar_nodes: 14,
};
const marginal = replayGreedy(
  'greedy_marginal',
  [30, 10, 5],
  [600, 1200, 600],
  8,
);
const spec = replayGreedy('greedy_spec', [30, 10, 5], [600, 1200, 600], 8);
afterEach(() => vi.unstubAllGlobals());

describe('bus capacity', () => {
  it('uses the configured capacity when state omits it', () =>
    expect(isNearFull(72, fleetCapacity({}, { capacity: 80 }))).toBe(true));
  it('uses an individual bus capacity first', () =>
    expect(fleetCapacity({ capacity: 100 }, { capacity: 80 })).toBe(100));
  it('hides near-full status when capacity is unknown', () =>
    expect(isNearFull(100, fleetCapacity({}, {}))).toBe(false));
});
describe('allocation replay', () => {
  it('marginal picks follow diminishing waiting time', () =>
    expect(marginal.picks.map((p) => p.route)).toEqual([0, 1, 0, 1, 2]));
  it('shows marginal priorities for every pick', () =>
    expect(marginal.picks.map((p) => p.priority)).toEqual([
      9000, 6000, 3000, 2000, 1500,
    ]));
  it('reports the tied runner-up', () =>
    expect(marginal.picks[4].runnerUp).toEqual({ route: 0, priority: 1500 }));
  it('counts the final marginal fleet', () =>
    expect(marginal.counts).toEqual([3, 3, 2]));
  it('spec uses demand per next bus', () =>
    expect(spec.picks.map((p) => p.priority)).toEqual([15, 10, 7.5, 6, 5]));
  it('spec breaks its final tie by current count', () =>
    expect(spec.picks.map((p) => p.route)).toEqual([0, 0, 0, 0, 1]));
  it('counts the final spec fleet', () =>
    expect(spec.counts).toEqual([5, 2, 1]));
  it('respects the route minimum', () =>
    expect(replayGreedy('greedy_queue', [1, 1, 1], [20, 20, 20], 6, 2)).toEqual(
      { counts: [2, 2, 2], picks: [] },
    ));
  it('breaks equal count and priority by route ID', () =>
    expect(replayGreedy('greedy_queue', [1, 1], [20, 20], 3).counts).toEqual([
      2, 1,
    ]));
  it('uses the marginal formula on queue-adjusted demand', () =>
    expect(priority('greedy_queue', 30, 600, 2)).toBe(3000));
  it.each([
    [2, 5, '+3'],
    [5, 2, '-3'],
    [1, 1, '0'],
  ] as const)('labels %i to %i', (a, b, s) => expect(deltaLabel(a, b)).toBe(s));
  it.each([
    ['applied', 'Applied'],
    ['no_change', 'No change (improvement below the hysteresis threshold)'],
    ['skipped', 'Skipped (fewer running buses than routes)'],
  ] as const)('labels %s', (k, s) => expect(outcomeLabel(k)).toBe(s));
  it.each([
    [0.384, '38.4% lower expected wait (proxy)'],
    [0, 'no improvement'],
    [-0.5, 'no improvement'],
  ] as const)('formats proxy %s', (n, s) =>
    expect(improvementLabel(n)).toBe(s),
  );
});
describe('move and estimate explanations', () => {
  it.each(['controller', 'manual'] as const)('explains %s A* moves', (kind) =>
    expect(moveSentence({ ...m, kind })).toBe(
      "Bus 7 moved from R2 to R4 at 09:05. A* found the fastest entry stop 'Name' (6.1 min away) after searching 14 nodes.",
    ),
  );
  it('identifies a matrix selection', () =>
    expect(moveSentence({ ...m, astar_nodes: 0 })).toContain(
      'travel-time matrix',
    ));
  it('explains cancellations', () =>
    expect(moveSentence({ ...m, cancelled: true })).toBe(
      'Move of bus 7 to R4 was cancelled at 09:05: no stop of R4 is reachable with the current road blocks, so the bus kept its route.',
    ));
  it('explains anomaly dispatch', () =>
    expect(
      moveSentence({
        ...m,
        kind: 'anomaly',
        bus: 3,
        time_min: 375,
        to_route: 0,
      }),
    ).toBe('Reserve bus 3 was sent to R1 at 06:15 (demand alert).'));
  it('formats multipliers', () =>
    expect(multiplierLabel(2.4567)).toBe('2.46x the forecast'));
  it('keeps signed deviations and breaks ties by ID', () => {
    const rows = [1.5, 0.5, 2].map((multiplier, stop) => ({
      ...nowcast.stops[0],
      stop,
      multiplier,
    }));
    expect(
      nowcastBarRows(rows.reverse(), 2).map((x) => [x.stop, x.deviation]),
    ).toEqual([
      [2, 1],
      [0, 0.5],
    ]);
    expect(nowcastBarRows(rows, 3)[2].deviation).toBe(-0.5);
  });
  it('chooses the 15 largest deviations from the real response', () => {
    const expected = [...nowcast.stops]
      .sort(
        (a, b) =>
          Math.abs(1 - b.multiplier) - Math.abs(1 - a.multiplier) ||
          a.stop - b.stop,
      )
      .slice(0, 15);
    expect(nowcastBarRows(nowcast.stops, 15).map((r) => r.stop)).toEqual(
      expected.map((r) => r.stop),
    );
  });
});
describe('recorded API contracts', () => {
  it.each([
    ['decision', decision],
    ['moves', { moves }],
    ['nowcast', nowcast],
  ] as const)('accepts %s', (name, obj) =>
    expect(decisionContract('/api/' + name, 'GET', obj)?.ok).toBe(true),
  );
  it.each([
    ['decision', { ...decision, proxy_new: undefined }],
    ['moves', { moves: [{ ...moves[0], cancelled: undefined }] }],
    [
      'nowcast',
      { ...nowcast, stops: [{ ...nowcast.stops[0], alpha: undefined }] },
    ],
  ])('rejects missing fields in %s', (name, obj) =>
    expect(decisionContract('/api/' + name, 'GET', obj)?.ok).toBe(false),
  );
});
describe('decision panels', () => {
  it('handles an empty decision history', () => {
    render(
      <DecisionCard policy="greedy_queue" decision={{ available: false }} />,
    );
    expect(screen.getByText('No decision yet')).toBeVisible();
  });
  it('shows the recorded decision and every route row', () => {
    render(<DecisionCard policy="greedy_queue" decision={decision} />);
    expect(screen.getByText(outcomeLabel(decision.outcome))).toBeVisible();
    const rows = screen.getAllByRole('row').slice(1);
    expect(
      rows.map((r) => within(r).getByRole('rowheader').textContent),
    ).toEqual(decision.routes.map((r) => r.name));
    rows.forEach((r, i) =>
      expect(
        within(r)
          .getAllByRole('cell')
          .map((c) => c.textContent),
      ).toEqual([
        decision.routes[i].demand.toFixed(1),
        (decision.routes[i].cycle_s / 60).toFixed(1),
        String(decision.routes[i].buses_before),
        String(decision.routes[i].target),
        deltaLabel(decision.routes[i].buses_before, decision.routes[i].target),
      ]),
    );
  });
  it('compares the recorded targets with the replay', () => {
    render(<DecisionCard policy="greedy_queue" decision={decision} />);
    const rs = decision.routes;
    const replay = replayGreedy(
      'greedy_queue',
      rs.map((r) => r.demand),
      rs.map((r) => r.cycle_s),
      rs.reduce((n, r) => n + r.buses_before, 0),
    );
    expect(Boolean(screen.queryByRole('alert'))).toBe(
      replay.counts.some((n, i) => n !== rs[i].target),
    );
  });
  it('shows a visible disagreement', () => {
    render(
      <DecisionCard
        policy="greedy_queue"
        decision={{
          ...decision,
          routes: decision.routes.map((r) => ({ ...r, target: 0 })),
        }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('replay differs');
  });
  it('selects the newest recorded move and pans to its entry', () => {
    const pan = vi.fn();
    render(<MoveReasons moves={moves} onPan={pan} />);
    const row = screen.getAllByRole('row')[1];
    expect(row).toHaveTextContent(moves[0].entry_stop_name);
    fireEvent.click(within(row).getByRole('button'));
    expect(pan).toHaveBeenCalledWith(moves[0].entry_stop);
    expect(screen.getByText(moveSentence(moves[0]))).toBeVisible();
  });
  it('filters kind and explains cancellation without panning', () => {
    const pan = vi.fn(),
      cancelled = {
        ...m,
        kind: 'controller' as const,
        cancelled: true,
        entry_stop: -1,
      };
    render(<MoveReasons moves={[cancelled, ...moves]} onPan={pan} />);
    fireEvent.change(screen.getByLabelText('Move kind'), {
      target: { value: 'controller' },
    });
    expect(screen.getAllByRole('row')).toHaveLength(2);
    fireEvent.click(screen.getByText('Cancelled'));
    expect(screen.getByText(moveSentence(cancelled))).toBeVisible();
    expect(pan).not.toHaveBeenCalled();
  });
  const settings = { nowcast: false, deadhead: 'matrix' as const };
  it('shows off state and posts only nowcast', () => {
    const save = vi.fn(() => new Promise<void>(() => {}));
    render(
      <NowcastPanel
        data={{ enabled: false, stops: [] }}
        settings={settings}
        onSave={save}
      />,
    );
    expect(screen.getByText('Nowcasting is off')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Enable nowcast'));
    expect(save).toHaveBeenCalledWith({ nowcast: true });
    expect(screen.getByLabelText('Deadhead routing')).toBeDisabled();
  });
  it('posts only deadhead and surfaces the server error code', async () => {
    const save = vi
      .fn()
      .mockRejectedValue(new ApiError(400, 'invalid_argument', 'Invalid mode'));
    render(<NowcastPanel data={nowcast} settings={settings} onSave={save} />);
    fireEvent.change(screen.getByLabelText('Deadhead routing'), {
      target: { value: 'astar' },
    });
    expect(save).toHaveBeenCalledWith({ deadhead: 'astar' });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'invalid_argument',
    );
  });
  it('injects the requested crowd into the live stop separately from the drill', async () => {
    const post = vi.fn();
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === '/api/inject') {
        const body = JSON.parse(String(init?.body));
        post(body);
        return Response.json({...body,time_s:21600});
      }
      const name = url.split('?')[0].split('/').pop();
      try { return Response.json(fixture(name!)); }
      catch { return Response.json({}); }
    });
    render(<AppStateProvider><CrowdLab /></AppStateProvider>);
    const add = screen.getByRole('button',{name:'Add crowd to selected stop now'});
    await waitFor(()=>expect(add).toBeEnabled());
    const stop = Number((screen.getByLabelText('Starting stop') as HTMLSelectElement).value);
    fireEvent.change(screen.getByLabelText('Crowd size',{exact:true}),{target:{value:'250'}});
    fireEvent.click(add);
    expect(await screen.findByText(/^Added 250 people at/)).toBeVisible();
    expect(post).toHaveBeenCalledWith({stop,count:250,ride:0});
  });
  it('posts greedy_queue through the allocation control', async () => {
    const post = vi.fn();
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === '/api/allocate') {
        post(JSON.parse(String(init?.body)));
        return Response.json({
          policy: 'greedy_queue',
          decision: { moves_applied: 1 },
        });
      }
      const name = url.split('?')[0].split('/').pop();
      try {
        return Response.json(fixture(name!));
      } catch {
        return Response.json({});
      }
    });
    render(
      <AppStateProvider>
        <ControlPanel />
      </AppStateProvider>,
    );
    fireEvent.change(screen.getByLabelText('Allocation policy'), {
      target: { value: 'greedy_queue' },
    });
    fireEvent.click(screen.getByText('Re-allocate now'));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith({
        policy: 'greedy_queue',
        predictor: 'ma',
        force: true,
      }),
    );
  });
});
