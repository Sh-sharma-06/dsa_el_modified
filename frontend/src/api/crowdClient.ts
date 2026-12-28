import { getJson, postJson } from './client';
import type { DrillRequest, DrillResponse, BlockRequest, BlockCreated, RoadBlock, RoadEdge, Flow, OD, Series, Pattern } from './crowdTypes';
import type { StopsResponse } from './types';
export const crowdApi = {
  stops: () => getJson<StopsResponse>('/api/stops'),
  inject: (stop: number, count: number) => postJson<{stop:number;count:number;time_s:number}>('/api/inject',{stop,count,ride:0}),
  multiplier: (body: {stop:number;mult:number} | {all:number}) => postJson<{ok:boolean}>('/api/multiplier',body),
  drill: (body: DrillRequest) => postJson<DrillResponse>('/api/drill',body,{timeoutMs:20_000}),
  near: (lat:number,lng:number,radius=60) => getJson<{edges: RoadEdge[]}>(`/api/edges/near?lat=${lat}&lng=${lng}&radius=${radius}`),
  blocks: () => getJson<{blocks: RoadBlock[]}>('/api/blocks'),
  block: (body: BlockRequest) => postJson<BlockCreated>('/api/blocks',body),
  clear: (block_id:number) => postJson<{block_id:number;scheduled_min:number}>('/api/blocks/clear',{block_id}),
  flow: (stop:number) => getJson<Flow>(`/api/flow?stop=${stop}`),
  od: (route:number) => getJson<OD>(`/api/od?route=${route}`),
  series: () => getJson<Series>('/api/series'),
  ride: (pattern:Pattern|'fixed',fixed:number) => postJson<{ok:boolean}>('/api/sim/ride',{pattern,fixed}),
};
