import type { Plugin, ViteDevServer, PreviewServer } from 'vite';
import { loadEnv } from 'vite';
import { resolve } from 'node:path';

function register(server: ViteDevServer | PreviewServer) {
  const key = process.env.TOMTOM_API_KEY || loadEnv(
    server.config.mode, resolve(server.config.root, '../backend'), 'TOMTOM_API_KEY'
  ).TOMTOM_API_KEY;
  server.middlewares.use('/local/traffic-flow', async (req, res) => {
    function reply(status: number, body: object) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    }
    const url = new URL(req.url || '/', 'http://localhost');
    const point = url.searchParams.get('point') || '';
    const [lat, lon] = point.split(',').map(Number);
    if (req.method !== 'GET' || !/^\d+\.\d+,\d+\.\d+$/.test(point) ||
        lat < 12 || lat > 14 || lon < 77 || lon > 78.5) {
      return reply(400, {error: 'Choose a point in Bengaluru.'});
    }
    if (!key) return reply(503, {error: 'Set TOMTOM_API_KEY on the local frontend server and restart it.'});
    const endpoint = new URL('https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/15/json');
    endpoint.search = new URLSearchParams({point, key, unit:'KMPH'}).toString();
    try {
      const response = await fetch(endpoint, {signal: AbortSignal.timeout(6500)});
      if (!response.ok) return reply(502, {error: 'TomTom traffic unavailable (HTTP '+response.status+').'});
      const {flowSegmentData: flow} = await response.json();
      if (!flow || !Number.isFinite(flow.currentSpeed) || flow.currentSpeed < 0)
        return reply(502, {error:'No traffic speed available here.'});
      reply(200, {speed:flow.currentSpeed, closed:flow.roadClosure === true});
    } catch {
      reply(502, {error:'Could not reach TomTom for this road.'});
    }
  });
}

export const trafficFlow: Plugin = {
  name:'local-tomtom-flow', configureServer:register, configurePreviewServer:register
};
