import {expect,it} from 'vitest';
import {allocateSeats} from './allocateSeats';
it('reserves seats for a later overdue queue and keeps boarding within budget',()=>{
  const queues=[{name:'First',waiting:90,urgent:false},{name:'Second',waiting:60,urgent:true}];
  expect(allocateSeats(queues,2).map(r=>r.left)).toEqual([30,0]);
  expect(allocateSeats(queues.map(r=>({...r,urgent:false})),2).map(r=>r.left)).toEqual([0,30]);
  expect(allocateSeats(queues,0).map(r=>r.board)).toEqual([0,0]);
});
