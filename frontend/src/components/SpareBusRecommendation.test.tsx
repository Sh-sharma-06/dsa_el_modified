import {fireEvent, render, screen} from '@testing-library/react';
import {expect, it, vi} from 'vitest';
import {SpareBusRecommendation} from './SpareBusRecommendation';

const sim = vi.hoisted(() => ({clock: 360, hang: false}));
vi.mock('../state/AppState', () => ({
  useAppState: () => ({
    config: {capacity:40},
    routes: {routes:[{id:0,name:'North',stops:[1]}, {id:1,name:'South',stops:[2]}]},
    state: {
      geometry_version:1, clock_min:sim.clock,
      buses:[{id:7,state:'reserve',pending_route:-2,stop_idx:0}],
      queues:[{stop:1,waiting:90},{stop:2,waiting:75}]
    }
  })
}));
vi.mock('../api/client', () => ({
  postJson: async (_url:string, request:{to_stop:number;mode:string;algo:string}) => {
    expect(request.mode).toBe('traffic');
    expect(request.algo).toBe('astar');
    if (sim.hang) return new Promise(() => {});
    return {astar:{found:true,time_s:request.to_stop===2?120:300}};
  }
}));

it('shows the faster pickup when a spare bus can fill all 40 seats on either route', async () => {
  render(<SpareBusRecommendation/>);
  expect(await screen.findByText('South could pick up 40 extra passengers with one 40-seat bus.')).toBeVisible();
  expect(screen.getByText(/Available reserve: Bus 7.*2.0 min/)).toBeVisible();
  expect(screen.getByRole('row',{name:'North 90 0 40'})).toBeVisible();
});

it('renders the arrival-time view with an adjustable minute window defaulting to 10', async () => {
  render(<SpareBusRecommendation/>);
  const input = screen.getByLabelText('Count running buses arriving within') as HTMLInputElement;
  expect(input.value).toBe('10');
  expect(screen.getByTestId('spare-eta-view')).toHaveTextContent('North could pick up 40 extra passengers considering only buses arriving within 10 min.');
  fireEvent.change(input, { target: { value: '5' } });
  expect(input.value).toBe('5');
  expect(screen.getByTestId('spare-eta-view')).toHaveTextContent('considering only buses arriving within 5 min.');
});

it('keeps the chosen route while arrival times refresh', async () => {
  const view = render(<SpareBusRecommendation/>);
  const chosen = 'South could pick up 40 extra passengers with one 40-seat bus.';
  expect(await screen.findByText(chosen)).toBeVisible();
  sim.hang = true;
  sim.clock = 365;
  view.rerender(<SpareBusRecommendation/>);
  expect(screen.getByText(chosen)).toBeVisible();
  sim.hang = false;
  sim.clock = 360;
});
