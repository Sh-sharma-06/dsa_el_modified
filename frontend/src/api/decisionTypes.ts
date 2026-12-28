export interface RouteDecision {
  route: number;
  name: string;
  demand: number;
  cycle_s: number;
  buses_before: number;
  target: number;
}
export type Outcome = 'applied' | 'no_change' | 'skipped';
export type Decision =
  | { available: false }
  | {
      available: true;
      time_min: number;
      outcome: Outcome;
      moves: number;
      proxy_cur: number;
      proxy_new: number;
      improvement: number;
      hysteresis: number;
      routes: RouteDecision[];
    };
export interface Move {
  time_min: number;
  bus: number;
  from_route: number;
  to_route: number;
  entry_stop: number;
  entry_stop_name: string;
  deadhead_s: number;
  astar_nodes: number;
  kind: 'controller' | 'manual' | 'anomaly';
  cancelled: boolean;
}
export interface Estimate {
  stop: number;
  name: string;
  multiplier: number;
  alpha: number;
  beta: number;
}
export interface Nowcast {
  enabled: boolean;
  stops: Estimate[];
}
export interface Settings {
  nowcast: boolean;
  deadhead: 'matrix' | 'astar';
}
