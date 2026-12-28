export type Pattern = 'short' | 'uniform' | 'long' | 'hub';
export type Metric = 'board' | 'delivered';
export interface DrillRequest {
  stop: number; scope: 'stop' | 'route'; count: number; start_min: number; capacity: number;
  patterns: Pattern[]; max_buses: number; horizon_min: number; target_clear_min: number; background: boolean;
}
export interface DrillResult {
  buses: number; cleared: boolean; board_clear_min: number; delivered_min: number;
  mean_wait_s: number; max_wait_s: number; full_bus_events: number; still_waiting: number;
}
export interface PatternSeries {
  pattern: Pattern; results: DrillResult[]; recommended_buses: number | null; alight_by_stop: number[];
}
export interface DrillResponse {
  route: number; route_name: string; crowd_total: number; assumptions: string; patterns: PatternSeries[];
  best_case: 'short'; worst_case: 'long'; recommended_best: number | null; recommended_worst: number | null;
}
export interface RoadEdge {
  edge: number; from: number; to: number; road: string; class: number; length_m: number;
  blocked: boolean; factor: number; lat: number; lng: number;
}
export type Reason = 'flood' | 'construction' | 'accident' | 'other';
export interface BlockRequest { edge: number; reason: Reason; text: string; duration_min?: number }
export interface Impact {
  route: number; leg: number; old_time_s: number; new_time_s: number;
  delta_s: number | null; found: boolean; nodes_explored: number;
}
export interface BlockCreated extends Omit<BlockRequest,'duration_min'> {
  block_id: number; scheduled_min: number; until_min: number | null; impact: Impact[];
}
export interface RoadBlock extends BlockCreated { since: number; until: number | null; status: 'scheduled' | 'active' }
export interface Destination { stop: number; name: string; count: number }
export interface Flow { boarded: number; alighted: number; waiting: number; oldest_wait_s: number; destinations: Destination[] }
export interface OD { stops: number[]; matrix: number[][] }
export interface Slice { t_min: number; arrived: number; boarded: number; waiting: number; mean_wait_boarded_s: number; full_bus_events: number; buses_running: number }
export interface RouteSeries { route: number; points: { t_min: number; boarded: number; mean_wait_s: number }[] }
export interface Series { points: Slice[]; routes: RouteSeries[] }
