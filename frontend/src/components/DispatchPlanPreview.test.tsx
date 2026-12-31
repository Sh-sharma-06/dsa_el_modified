import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DispatchPlanPreview,
  resolveBusStopPosition,
  type AppliedDispatchPlan,
} from './DispatchPlanPreview';

afterEach(() => {
  vi.useRealTimers();
});

const samplePlan: AppliedDispatchPlan = {
  fingerprint: 'fp-1',
  service: 'Via-C',
  from: 'A',
  to: 'B',
  stops: [
    { name: 'A', waiting: 30 },
    { name: 'C', waiting: 25 },
    { name: 'B', waiting: 0 },
  ],
  budget: 1,
  capacity: 40,
  dropoffMode: 'fixed2',
  preview: {
    simulated_preview: true,
    service: 'Via-C',
    destination: 'B',
    stop_count: 3,
    dropoff_mode: 'fixed2',
    capacity: 40,
    required: 2,
    budget: 1,
    available_reserve: 3,
    assigned: 1,
    limiting_factor: 'budget',
    assigned_reason: 'Fewer buses assigned than required because the bus budget caps dispatch.',
    assigned_bus_ids: [33],
    buses: [
      {
        bus_id: 33,
        bus_index: 1,
        stops: [
          { idx: 0, name: 'A', arrived_onboard: 0, got_off: 0, boarded: 30, leaving_onboard: 30, still_waiting: 0 },
          { idx: 1, name: 'C', arrived_onboard: 30, got_off: 2, boarded: 12, leaving_onboard: 40, still_waiting: 13 },
          { idx: 2, name: 'B', arrived_onboard: 40, got_off: 40, boarded: 0, leaving_onboard: 0, still_waiting: 0 },
        ],
      },
    ],
    summary_stops: [
      { idx: 0, name: 'A', initial_waiting: 30, total_got_off: 0, total_boarded: 30, still_waiting: 0 },
      { idx: 1, name: 'C', initial_waiting: 25, total_got_off: 2, total_boarded: 12, still_waiting: 13 },
      { idx: 2, name: 'B', initial_waiting: 0, total_got_off: 40, total_boarded: 0, still_waiting: 0 },
    ],
    totals: {
      waiting: 55,
      picked_up: 42,
      delivered_to_b: 40,
      got_off_earlier: 2,
      still_waiting: 13,
      balanced_demand: true,
      balanced_riders: true,
    },
  },
};

describe('DispatchPlanPreview (Tasks 4 & C)', () => {
  it('shows all 5 steps and balanced totals without stale banner when fingerprint matches', () => {
    render(<DispatchPlanPreview plan={samplePlan} currentFingerprint="fp-1" />);
    expect(screen.getByText(/Preview on the planner path/)).toBeInTheDocument();
    expect(screen.getByText(/Plan received:/)).toBeInTheDocument();
    expect(screen.getByText(/Capacity checked:/)).toBeInTheDocument();
    expect(screen.getByText(/Buses assigned:/)).toBeInTheDocument();
    expect(screen.getByText(/Trip in progress/)).toBeInTheDocument();
    expect(screen.getByText(/Trip completed:/)).toBeInTheDocument();
    expect(screen.getByText(/55 waiting = 42 picked up \+ 13 still waiting/)).toBeInTheDocument();
    expect(screen.getByText(/42 picked up = 40 delivered \+ 2 got off earlier/)).toBeInTheDocument();
    expect(screen.queryByTestId('dispatch-plan-stale')).not.toBeInTheDocument();
  });

  it('animates Play, Pause, and Restart while highlighting the active stop row', () => {
    vi.useFakeTimers();
    render(<DispatchPlanPreview plan={samplePlan} currentFingerprint="fp-1" />);

    expect(screen.getByTestId('dispatch-row-33-0')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('dispatch-live-readout')).toHaveTextContent('at A');

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId('dispatch-row-33-1')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('dispatch-live-readout')).toHaveTextContent('at C');
    expect(screen.getByTestId('dispatch-live-readout')).toHaveTextContent('Onboard: 30');
    expect(screen.getByTestId('dispatch-live-readout')).toHaveTextContent('Got off: 2');
    expect(screen.getByTestId('dispatch-live-readout')).toHaveTextContent('Boarded: 12');
    expect(screen.getByTestId('dispatch-live-readout')).toHaveTextContent('Still waiting: 13');

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('dispatch-row-33-1')).toHaveAttribute('data-active', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(screen.getByTestId('dispatch-row-33-0')).toHaveAttribute('data-active', 'true');
  });

  it('marks the applied plan out of date when planner fingerprint changes', () => {
    render(<DispatchPlanPreview plan={samplePlan} currentFingerprint="fp-2" />);
    expect(screen.getByTestId('dispatch-plan-stale')).toHaveTextContent('Plan out of date');
  });

  it('places the bus at the named stop coordinate for unevenly spaced stops', () => {
    const unevenPlan = {
      path: [
        [12.90, 77.50] as [number, number],
        [12.95, 77.55] as [number, number],
        [13.00, 77.60] as [number, number],
      ],
      stopPositions: [
        [12.90, 77.50] as [number, number], // A
        [12.91, 77.51] as [number, number], // C (close to A, NOT the midpoint 12.95, 77.55)
        [13.00, 77.60] as [number, number], // B
      ],
    };
    expect(resolveBusStopPosition(unevenPlan, 0, 3)).toEqual([12.90, 77.50]);
    expect(resolveBusStopPosition(unevenPlan, 1, 3)).toEqual([12.91, 77.51]);
    expect(resolveBusStopPosition(unevenPlan, 2, 3)).toEqual([13.00, 77.60]);
  });
});
