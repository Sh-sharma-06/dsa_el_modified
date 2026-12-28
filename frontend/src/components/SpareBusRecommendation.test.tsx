import {render, screen} from '@testing-library/react';
import {expect, it, vi} from 'vitest';
import {SpareBusRecommendation} from './SpareBusRecommendation';

vi.mock('../state/AppState', () => ({
  useAppState: () => ({
    config: {capacity:60},
    routes: {routes:[{id:0,name:'North',stops:[1]}, {id:1,name:'South',stops:[2]}]},
    state: {
      geometry_version:1, clock_min:360,
      buses:[{id:7,state:'reserve',pending_route:-2,stop_idx:0}],
      queues:[{stop:1,waiting:90},{stop:2,waiting:75}]
    }
  })
}));
vi.mock('../api/client', () => ({
  postJson: async (_url:string, request:{to_stop:number;mode:string;algo:string}) => {
    expect(request.mode).toBe('traffic');
    expect(request.algo).toBe('astar');
    return {astar:{found:true,time_s:request.to_stop===2?120:300}};
  }
}));

it('shows the faster pickup when a spare bus can fill all 60 seats on either route', async () => {
  render(<SpareBusRecommendation/>);
  expect(await screen.findByText('South could pick up 60 extra passengers with one 60-seat bus.')).toBeVisible();
  expect(screen.getByText(/Available reserve: Bus 7.*2.0 min/)).toBeVisible();
  expect(screen.getByRole('row',{name:'North 90 0 60'})).toBeVisible();
});
