import { getJson, postJson } from './client';
import type { ConfigResponse } from './types';
import type { Decision, Move, Nowcast, Settings } from './decisionTypes';
export const getDecision = () => getJson<Decision>('/api/decision');
export const getMoves = () => getJson<{ moves: Move[] }>('/api/moves?limit=50');
export const getNowcast = () => getJson<Nowcast>('/api/nowcast');
export const getSettings = () =>
  getJson<ConfigResponse & Settings>('/api/config');
export const setSettings = (patch: Partial<Settings>) =>
  postJson<Settings>('/api/config/sim', patch);
