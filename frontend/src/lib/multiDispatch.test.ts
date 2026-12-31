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
      40,
    );
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatchObject({ busNumber: 1, routeName: 'North', extraPickups: 40, gapBefore: 130, gapAfter: 90 });
    expect(steps[1]).toMatchObject({ busNumber: 2, routeName: 'North', extraPickups: 40, gapBefore: 90, gapAfter: 50 });
    expect(steps[2]).toMatchObject({ busNumber: 3, routeName: 'South', extraPickups: 40, gapBefore: 80, gapAfter: 40 });
  });

  it('stops early when all queues are covered', () => {
    const steps = assignSpareBuses(
      [
        { id: 0, name: 'North', waiting: 45, freeSeats: 10 }, // gap 35
        { id: 1, name: 'South', waiting: 20, freeSeats: 30 }, // gap 0
      ],
      3,
      40,
    );
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ busNumber: 1, routeName: 'North', extraPickups: 35, gapAfter: 0 });
  });

  it('clamps spare bus count to 1..3', () => {
    const routes = [{ id: 0, name: 'North', waiting: 500, freeSeats: 0 }];
    expect(assignSpareBuses(routes, 0, 40)).toHaveLength(1);
    expect(assignSpareBuses(routes, 5, 40)).toHaveLength(3);
  });
});
