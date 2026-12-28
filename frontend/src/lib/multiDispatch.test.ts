import { describe, expect, it } from 'vitest';
import { assignSpareBuses } from './multiDispatch';

describe('assignSpareBuses (1 to 3 spare buses)', () => {
  it('assigns sequentially and reduces remaining demand after each bus', () => {
    const steps = assignSpareBuses(
      [
        { id: 0, name: 'North', waiting: 150, freeSeats: 20 }, // gap 130
        { id: 1, name: 'South', waiting: 90, freeSeats: 10 },  // gap 80
      ],
      3,
      60,
    );
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatchObject({ busNumber: 1, routeName: 'North', extraPickups: 60, gapBefore: 130, gapAfter: 70 });
    expect(steps[1]).toMatchObject({ busNumber: 2, routeName: 'South', extraPickups: 60, gapBefore: 80, gapAfter: 20 });
    expect(steps[2]).toMatchObject({ busNumber: 3, routeName: 'North', extraPickups: 60, gapBefore: 70, gapAfter: 10 });
  });

  it('stops early when all queues are covered', () => {
    const steps = assignSpareBuses(
      [
        { id: 0, name: 'North', waiting: 45, freeSeats: 10 }, // gap 35
        { id: 1, name: 'South', waiting: 20, freeSeats: 30 }, // gap 0
      ],
      3,
      60,
    );
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ busNumber: 1, routeName: 'North', extraPickups: 35, gapAfter: 0 });
  });

  it('clamps spare bus count to 1..3', () => {
    const routes = [{ id: 0, name: 'North', waiting: 500, freeSeats: 0 }];
    expect(assignSpareBuses(routes, 0, 60)).toHaveLength(1);
    expect(assignSpareBuses(routes, 5, 60)).toHaveLength(3);
  });
});
