import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { BusState } from '../api/types';
import { fleetCapacity, isNearFull, loadFraction } from '../lib/capacity';
import { busPosition, simNowS } from '../lib/interpolate';
import { useMapState } from '../state/AppState';

const FRAME_MS = 100;

function loadRingColor(load: number, capacity: number): string {
  const frac = capacity > 0 ? loadFraction(load, capacity) : 0;
  if (frac >= 0.8) return '#dc2626';
  if (frac >= 0.5) return '#d97706';
  return '#16a34a';
}

function createSingleBusIcon(bus: BusState, capacity: number, dimmed: boolean): L.DivIcon {
  const ring = loadRingColor(bus.load, capacity);
  const opacity = dimmed ? 0.22 : 1;
  return L.divIcon({
    className: 'bus-div-icon',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div class="lr-bus-dot" style="border-color:${ring};opacity:${opacity}" title="Bus ${bus.id}: ${bus.load}/${capacity || '?'}">${bus.id}</div>`,
  });
}

function createGroupIcon(count: number, label: string | null, ringColor: string, dimmed: boolean): L.DivIcon {
  const opacity = dimmed ? 0.25 : 1;
  if (label) {
    return L.divIcon({
      className: 'bus-div-icon',
      iconSize: [86, 26],
      iconAnchor: [43, 13],
      html: `<div class="lr-bus-reserve" style="opacity:${opacity}">${label} (${count})</div>`,
    });
  }
  return L.divIcon({
    className: 'bus-div-icon',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    html: `<div class="lr-bus-group" style="border-color:${ringColor};opacity:${opacity}">×${count}</div>`,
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
 * Imperatively updates clean Leaflet bus markers every 100 ms.
 * - Single buses show only their number inside a small circle with load-colored ring.
 * - Buses sharing the same coordinates are grouped into one expandable marker.
 * - Reserve buses are grouped into one "Reserve" marker at the depot.
 * - Route filter highlights matching buses and fades others.
 */
function createLegacyBusIcon(bus: BusState, capacity: number): L.DivIcon {
  const nearFull = isNearFull(bus.load, capacity);
  const pct = Math.round(Math.min(1, Math.max(0, loadFraction(bus.load, capacity))) * 100);
  const ring = loadRingColor(bus.load, capacity);
  return L.divIcon({
    className: 'bus-div-icon',
    iconSize: [52, nearFull ? 48 : 38],
    iconAnchor: [26, 12],
    html: [
      `<div class="bus-marker-wrap${nearFull ? ' bus-marker-wrap--near-full' : ''}">`,
      `<span class="bus-marker-pill" style="background-color:${ring}">${bus.id}</span>`,
      `<span class="bus-load">`,
      `<span>${bus.load}${capacity ? '/' + capacity : ''}</span>`,
      capacity ? `<span class="bus-load-track"><span class="bus-load-fill${nearFull ? ' bus-load-fill--near-full' : ''}" style="width:${pct}%"></span></span>` : '',
      nearFull ? `<span class="bus-near-full-badge">near full</span>` : '',
      `</span>`,
      `</div>`,
    ].join(''),
  });
}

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
        const pos = busPosition(bus, geometry, stops, nowS);
        if (!pos) continue;
        const capacity = fleetCapacity(bus, config);
        if (bus.state === 'reserve') {
          reserveEntries.push({ bus, capacity, pos });
          continue;
        }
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

      // Reserve buses grouped into one marker at depot.
      if (reserveEntries.length > 0) {
        const rPos = reserveEntries[0].pos;
        const dimmed = activeRoute !== null;
        const metaKey = `reserve|${reserveEntries.map((e) => e.bus.id).join(',')}|${dimmed ? 1 : 0}`;
        upsert(
          'reserve-group',
          [rPos[0], rPos[1]],
          createGroupIcon(reserveEntries.length, 'Reserve', '#64748b', dimmed),
          `Reserve buses: ${reserveEntries.length} (click to list)`,
          groupPopupHtml(`Reserve buses (${reserveEntries.length})`, reserveEntries),
          metaKey,
          dimmed ? 50 : 120,
        );
      }

      for (const [, cluster] of clusters) {
        if (!compactMarkers) {
          for (const { bus, capacity } of cluster.entries) {
            const dimmed = activeRoute !== null && bus.route !== activeRoute;
            const markerKey = `bus-${bus.id}`;
            const metaKey = `l|${bus.id}|${bus.state}|${bus.route}|${bus.load}|${capacity}|${dimmed ? 1 : 0}`;
            const tooltip = `Bus ${bus.id} · R${bus.route + 1} · Load ${bus.load}/${capacity || '?'}`;
            upsert(
              markerKey,
              [cluster.pos[0], cluster.pos[1]],
              createLegacyBusIcon(bus, capacity),
              tooltip,
              groupPopupHtml(`Bus #${bus.id}`, [{ bus, capacity }]),
              metaKey,
              dimmed ? 80 : 250,
            );
          }
          continue;
        }
        if (cluster.entries.length === 1) {
          const { bus, capacity } = cluster.entries[0];
          const dimmed = activeRoute !== null && bus.route !== activeRoute;
          const markerKey = `bus-${bus.id}`;
          const metaKey = `s|${bus.id}|${bus.state}|${bus.route}|${bus.load}|${capacity}|${dimmed ? 1 : 0}`;
          const tooltip = `Bus ${bus.id} · R${bus.route + 1} · Load ${bus.load}/${capacity || '?'}`;
          upsert(
            markerKey,
            [cluster.pos[0], cluster.pos[1]],
            createSingleBusIcon(bus, capacity, dimmed),
            tooltip,
            groupPopupHtml(`Bus #${bus.id}`, cluster.entries),
            metaKey,
            dimmed ? 80 : 250,
          );
        } else {
          const ids = cluster.entries.map((e) => e.bus.id).sort((a, b) => a - b);
          const anyOnFilter =
            activeRoute === null || cluster.entries.some((e) => e.bus.route === activeRoute);
          const maxFrac = Math.max(
            ...cluster.entries.map((e) => (e.capacity > 0 ? loadFraction(e.bus.load, e.capacity) : 0)),
          );
          const ring = maxFrac >= 0.8 ? '#dc2626' : maxFrac >= 0.5 ? '#d97706' : '#16a34a';
          const markerKey = `grp-${ids.join('-')}`;
          const metaKey = `g|${ids.join(',')}|${Math.round(maxFrac * 100)}|${anyOnFilter ? 1 : 0}`;
          const tooltip = `${cluster.entries.length} buses here (click to expand)`;
          upsert(
            markerKey,
            [cluster.pos[0], cluster.pos[1]],
            createGroupIcon(cluster.entries.length, null, ring, !anyOnFilter),
            tooltip,
            groupPopupHtml(`${cluster.entries.length} buses at this location`, cluster.entries),
            metaKey,
            anyOnFilter ? 260 : 85,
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
