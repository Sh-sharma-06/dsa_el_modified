import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { BusState } from '../api/types';
import { fleetCapacity, isNearFull, loadFraction } from '../lib/capacity';
import { routeColor } from '../lib/format';
import { busPosition, simNowS } from '../lib/interpolate';
import { useMapState } from '../state/AppState';

const FRAME_MS = 100;

/** Picks white or dark text for readable contrast against a hex background color. */
function contrastText(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#0f172a' : '#ffffff';
}

function createSingleBusIcon(bus: BusState): L.DivIcon {
  const bg = bus.route >= 0 ? routeColor(bus.route) : '#e2e8f0';
  const fg = bus.route >= 0 ? contrastText(bg) : '#0f172a';
  return L.divIcon({
    className: 'bus-div-icon',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div class="lr-bus-dot" style="background-color:${bg};color:${fg}">${bus.id}</div>`,
  });
}

function createGroupIcon(count: number, label: string | null, bg: string): L.DivIcon {
  if (label) {
    return L.divIcon({
      className: 'bus-div-icon',
      iconSize: [86, 26],
      iconAnchor: [43, 13],
      html: `<div class="lr-bus-reserve">${label} (${count})</div>`,
    });
  }
  const fg = contrastText(bg);
  return L.divIcon({
    className: 'bus-div-icon',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    html: `<div class="lr-bus-group" style="background-color:${bg};color:${fg}">×${count}</div>`,
  });
}

function createLegacyBusIcon(bus: BusState, capacity: number): L.DivIcon {
  const nearFull = isNearFull(bus.load, capacity);
  const pct = Math.round(Math.min(1, Math.max(0, loadFraction(bus.load, capacity))) * 100);
  const bg = bus.route >= 0 ? routeColor(bus.route) : '#e2e8f0';
  const fg = contrastText(bg);
  return L.divIcon({
    className: 'bus-div-icon',
    iconSize: [52, nearFull ? 48 : 38],
    iconAnchor: [26, 12],
    html: [
      `<div class="bus-marker-wrap${nearFull ? ' bus-marker-wrap--near-full' : ''}">`,
      `<span class="bus-marker-pill" style="background-color:${bg};color:${fg}">${bus.id}</span>`,
      `<span class="bus-load">`,
      `<span>${bus.load}${capacity ? '/' + capacity : ''}</span>`,
      capacity ? `<span class="bus-load-track"><span class="bus-load-fill${nearFull ? ' bus-load-fill--near-full' : ''}" style="width:${pct}%"></span></span>` : '',
      nearFull ? `<span class="bus-near-full-badge">near full</span>` : '',
      `</span>`,
      `</div>`,
    ].join(''),
  });
}

function busRowHtml(bus: BusState, capacity: number): string {
  const routeText = bus.route >= 0 ? `R${bus.route + 1}` : 'Reserve';
  const nearFull = isNearFull(bus.load, capacity);
  const pct = Math.round(Math.min(1, Math.max(0, loadFraction(bus.load, capacity))) * 100);
  return [
    `<div style="padding:3px 0;border-bottom:1px solid #e2e8f0">`,
    `<strong>Bus #${bus.id}</strong> (${routeText})`,
    nearFull ? ` <span class="bus-near-full-badge">near full</span>` : '',
    `<div style="font-size:0.75rem;color:#475569">${bus.state} · Load: ${bus.load}${capacity ? ' / ' + capacity : ''} (${pct}%)</div>`,
    `</div>`,
  ].join('');
}

function groupPopupHtml(
  title: string,
  entries: Array<{ bus: BusState; capacity: number }>,
): string {
  return [
    `<div class="popup-card" style="max-height:200px;overflow-y:auto">`,
    `<strong style="display:block;margin-bottom:4px">${title}</strong>`,
    ...entries.map((e) => busRowHtml(e.bus, e.capacity)),
    `</div>`,
  ].join('');
}

/**
 * Imperatively updates Leaflet bus markers every 100 ms.
 * - compactMarkers=true (Fleet optimization): route-colored circles with 2px white border,
 *   showing only the bus number with readable contrast text; reserve buses in light grey;
 *   overlapping buses grouped into expandable count markers.
 * - When routeFilter is set to a single route (R1..R6), ONLY buses on that route are rendered
 *   and reserve buses are hidden.
 */
export function BusLayer({
  routeFilter = null,
  compactMarkers = false,
}: {
  routeFilter?: number | null;
  compactMarkers?: boolean;
}) {
  const map = useMap();
  const { getLatestTelemetry, subscribeTelemetry } = useMapState();

  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const metaRef = useRef<Map<string, string>>(new Map());
  const routeFilterRef = useRef<number | null>(routeFilter);

  useEffect(() => {
    routeFilterRef.current = routeFilter;
  }, [routeFilter]);

  useEffect(() => {
    const syncPositions = () => {
      const { state, fetchedAtMs, geometry, stops, config } = getLatestTelemetry();
      if (!state || stops.length === 0) return;

      const endMin = config?.end_min ?? 1320;
      const nowS = simNowS(state, fetchedAtMs, Date.now(), endMin);
      const activeRoute = routeFilterRef.current;

      const reserveEntries: Array<{ bus: BusState; capacity: number; pos: readonly [number, number] }> = [];
      const clusters = new Map<
        string,
        { pos: readonly [number, number]; entries: Array<{ bus: BusState; capacity: number }> }
      >();

      for (const bus of state.buses) {
        if (bus.state === 'reserve') {
          if (activeRoute !== null) continue; // Hide reserve buses when a single route is selected.
          const pos = busPosition(bus, geometry, stops, nowS);
          if (!pos) continue;
          reserveEntries.push({ bus, capacity: fleetCapacity(bus, config), pos });
          continue;
        }
        if (activeRoute !== null && bus.route !== activeRoute) continue; // Remove other routes' buses.
        const pos = busPosition(bus, geometry, stops, nowS);
        if (!pos) continue;
        const capacity = fleetCapacity(bus, config);
        const key = `${pos[0].toFixed(4)},${pos[1].toFixed(4)}`;
        const existing = clusters.get(key);
        if (existing) {
          existing.entries.push({ bus, capacity });
        } else {
          clusters.set(key, { pos, entries: [{ bus, capacity }] });
        }
      }

      const activeKeys = new Set<string>();

      const upsert = (
        key: string,
        latLng: L.LatLngExpression,
        icon: L.DivIcon,
        tooltipText: string,
        popupHtml: string,
        metaKey: string,
        zIndexOffset: number,
      ) => {
        activeKeys.add(key);
        let marker = markersRef.current.get(key);
        if (!marker) {
          marker = L.marker(latLng, { icon, zIndexOffset })
            .bindTooltip(tooltipText, { direction: 'top', offset: [0, -10] })
            .bindPopup(popupHtml)
            .addTo(map);
          markersRef.current.set(key, marker);
          metaRef.current.set(key, metaKey);
        } else {
          marker.setLatLng(latLng);
          marker.setZIndexOffset(zIndexOffset);
          if (metaRef.current.get(key) !== metaKey) {
            marker.setIcon(icon);
            marker.setTooltipContent(tooltipText);
            marker.setPopupContent(popupHtml);
            metaRef.current.set(key, metaKey);
          }
        }
      };

      // Reserve buses grouped into one light-grey marker at depot when viewing All routes.
      if (reserveEntries.length > 0 && activeRoute === null) {
        const rPos = reserveEntries[0].pos;
        const metaKey = `reserve|${reserveEntries.map((e) => e.bus.id).join(',')}`;
        upsert(
          'reserve-group',
          [rPos[0], rPos[1]],
          createGroupIcon(reserveEntries.length, 'Reserve', '#e2e8f0'),
          `Reserve buses: ${reserveEntries.length} (click to list)`,
          groupPopupHtml(`Reserve buses (${reserveEntries.length})`, reserveEntries),
          metaKey,
          120,
        );
      }

      for (const [, cluster] of clusters) {
        if (!compactMarkers) {
          for (const { bus, capacity } of cluster.entries) {
            const markerKey = `bus-${bus.id}`;
            const metaKey = `l|${bus.id}|${bus.state}|${bus.route}|${bus.load}|${capacity}`;
            const tooltip = `Bus ${bus.id} · R${bus.route + 1} · Load ${bus.load}/${capacity || '?'}`;
            upsert(
              markerKey,
              [cluster.pos[0], cluster.pos[1]],
              createLegacyBusIcon(bus, capacity),
              tooltip,
              groupPopupHtml(`Bus #${bus.id}`, [{ bus, capacity }]),
              metaKey,
              250,
            );
          }
          continue;
        }
        if (cluster.entries.length === 1) {
          const { bus, capacity } = cluster.entries[0];
          const markerKey = `bus-${bus.id}`;
          const metaKey = `s|${bus.id}|${bus.state}|${bus.route}|${bus.load}|${capacity}`;
          const tooltip = `Bus ${bus.id} · R${bus.route + 1} · Load ${bus.load}/${capacity || '?'}`;
          upsert(
            markerKey,
            [cluster.pos[0], cluster.pos[1]],
            createSingleBusIcon(bus),
            tooltip,
            groupPopupHtml(`Bus #${bus.id}`, cluster.entries),
            metaKey,
            250,
          );
        } else {
          const ids = cluster.entries.map((e) => e.bus.id).sort((a, b) => a - b);
          const groupBg = cluster.entries[0].bus.route >= 0 ? routeColor(cluster.entries[0].bus.route) : '#e2e8f0';
          const markerKey = `grp-${ids.join('-')}`;
          const metaKey = `g|${ids.join(',')}|${groupBg}`;
          const tooltip = `${cluster.entries.length} buses here (click to expand)`;
          upsert(
            markerKey,
            [cluster.pos[0], cluster.pos[1]],
            createGroupIcon(cluster.entries.length, null, groupBg),
            tooltip,
            groupPopupHtml(`${cluster.entries.length} buses at this location`, cluster.entries),
            metaKey,
            260,
          );
        }
      }

      for (const [key, marker] of markersRef.current.entries()) {
        if (!activeKeys.has(key)) {
          marker.remove();
          markersRef.current.delete(key);
          metaRef.current.delete(key);
        }
      }
    };

    syncPositions();
    const unsubscribe = subscribeTelemetry(syncPositions);
    const interval = window.setInterval(syncPositions, FRAME_MS);

    return () => {
      unsubscribe();
      window.clearInterval(interval);
    };
  }, [map, getLatestTelemetry, subscribeTelemetry, routeFilter, compactMarkers]);

  useEffect(() => {
    const markers = markersRef.current;
    const metas = metaRef.current;
    return () => {
      for (const marker of markers.values()) {
        marker.remove();
      }
      markers.clear();
      metas.clear();
    };
  }, []);

  return null;
}
