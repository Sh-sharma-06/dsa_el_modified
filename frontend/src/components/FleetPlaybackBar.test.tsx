import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { FleetPlaybackBar } from './FleetPlaybackBar';

let mockRunning = false;
let mockFinished = false;
const postJsonMock = vi.fn();
const pollStateNow = vi.fn().mockResolvedValue(undefined);
const refreshDashboardNow = vi.fn().mockResolvedValue(undefined);

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client');
  return {
    ...actual,
    postJson: (...args: unknown[]) => postJsonMock(...args),
  };
});

vi.mock('../state/AppState', () => ({
  useAppState: () => ({
    state: {
      running: mockRunning,
      finished: mockFinished,
      clock_min: 360,
      speed: 60,
    },
    config: { start_min: 360 },
    routes: { routes: [{ id: 0, name: 'R1' }, { id: 1, name: 'R2' }] },
    connectionStatus: 'connected',
    pollStateNow,
    refreshDashboardNow,
  }),
}));

describe('FleetPlaybackBar', () => {
  beforeEach(() => {
    mockRunning = false;
    mockFinished = false;
    postJsonMock.mockReset();
    pollStateNow.mockClear();
    refreshDashboardNow.mockClear();
  });

  it('posts start, pause, and reset, and allows Start again after Reset', async () => {
    postJsonMock.mockResolvedValue({ ok: true, clock_min: 360, running: true, speed: 60 });
    const { rerender } = render(<FleetPlaybackBar routeFilter={null} onRouteFilterChange={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => {
      expect(postJsonMock).toHaveBeenCalledWith('/api/sim/control', { action: 'start' });
    });

    mockRunning = true;
    rerender(<FleetPlaybackBar routeFilter={null} onRouteFilterChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => {
      expect(postJsonMock).toHaveBeenCalledWith('/api/sim/control', { action: 'pause' });
    });

    mockRunning = false;
    mockFinished = true;
    rerender(<FleetPlaybackBar routeFilter={null} onRouteFilterChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(postJsonMock).toHaveBeenCalledWith('/api/sim/control', { action: 'reset' });
    });

    mockRunning = false;
    mockFinished = false;
    rerender(<FleetPlaybackBar routeFilter={null} onRouteFilterChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => {
      expect(postJsonMock).toHaveBeenLastCalledWith('/api/sim/control', { action: 'start' });
    });
  });

  it('displays control errors on screen', async () => {
    postJsonMock.mockRejectedValue(new ApiError(400, 'invalid_argument', 'action failed'));
    render(<FleetPlaybackBar routeFilter={null} onRouteFilterChange={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid_argument: action failed');
  });
});
