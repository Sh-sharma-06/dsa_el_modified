import { describe, expect, it } from 'vitest';
import type { BusState, RouteSummary } from '../api/types';
import { detectBunching } from './bunching';

function makeBus(id: number, route: number, stopIdx: number): BusState {
  return {
    id,
    state: 'running',
    route,
    stop_idx: stopIdx,
    load: 20,
    pending_route: -2,
    motion: {
      moving: false,
      leg_route: route,
      leg_index: -1,
      from_stop: stopIdx,
      to_stop: stopIdx,
      depart_s: 0,
      arrive_s: 0,
    },
  };
}

const route: RouteSummary = {
  id: 0,
  name: 'R1: Loop',
  stops: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  loop_min: 20,
  cycle_min: 20,
  buses: 2,
  demand: 100,
  priority: 1,
};

describe('detectBunching', () => {
  it('flags buses within 1 stop and suggests a hold time to restore even headway', () => {
    const alerts = detectBunching([makeBus(1, 0, 2), makeBus(2, 0, 3)], [route]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      routeName: 'R1: Loop',
      trailBusId: 1,
      leadBusId: 2,
      stopGap: 1,
      headwayMin: 2,
      targetHeadwayMin: 10,
      suggestedHoldMin: 8,
    });
  });

  it('returns no alerts when buses are evenly spaced', () => {
    const alerts = detectBunching([makeBus(1, 0, 0), makeBus(2, 0, 5)], [route]);
    expect(alerts).toEqual([]);
  });
});
