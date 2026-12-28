import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { BusState } from '../api/types';
import { fleetCapacity, isNearFull, loadFraction } from '../lib/capacity';
import { busStateColor } from '../lib/format';
import { busPosition, simNowS } from '../lib/interpolate';
import { useMapState } from '../state/AppState';

const FRAME_MS = 100;


function createBusIcon(bus: BusState, capacity: number): L.DivIcon {
  const color = busStateColor(bus.state);
  const nearFull = isNearFull(bus.load, capacity);
  const pct = Math.round(
    Math.min(1, Math.max(0, loadFraction(bus.load, capacity))) * 100,
  );

  return L.divIcon({
    className: 'bus-div-icon',
    iconSize: [52, nearFull ? 48 : 38],
    iconAnchor: [26, 12],
    html: [
      `<div class="bus-marker-wrap${nearFull ? ' bus-marker-wrap--near-full' : ''}">`,
      `<span class="bus-marker-pill" style="background-color:${color}">Sim ${bus.id}</span>`,
      `<span class="bus-load">`,
      `<span>${bus.load}${capacity ? '/'+capacity : ''}</span>`,
      capacity ? `<span class="bus-load-track"><span class="bus-load-fill${nearFull ? ' bus-load-fill--near-full' : ''}" style="width:${pct}%"></span></span>` : '',
      nearFull ? `<span class="bus-near-full-badge">near full</span>` : '',
      `</span>`,
      `</div>`,
    ].join(''),
  });
}

function busPopupHtml(bus: BusState, capacity: number): string {
  const routeText = bus.route >= 0 ? `R${bus.route + 1}` : 'Reserve';
  const nearFull = isNearFull(bus.load, capacity);
  const pct = Math.round(
    Math.min(1, Math.max(0, loadFraction(bus.load, capacity))) * 100,
  );
  return [
    `<div class="popup-card">`,
    `<strong>Bus #${bus.id}</strong>`,
    nearFull ? ` <span class="bus-near-full-badge">near full</span>` : '',
    `<div>State: ${bus.state}</div>`,
    `<div>Route: ${routeText}</div>`,
    `<div>Stop idx: ${bus.stop_idx}</div>`,
    `<div>Load: ${bus.load}${capacity ? ' / '+capacity : ''}</div>`,
    capacity ? `<div class="bus-load-track"><div class="bus-load-fill${nearFull ? ' bus-load-fill--near-full' : ''}" style="width:${pct}%"></div></div>` : '',
    `</div>`,
  ].join('');
}

/**
 * Imperatively updates Leaflet bus markers every 100 ms using continuous
 * interpolation without subscribing to 1 Hz state updates or putting coordinates in React state.
 */
export function BusLayer() {
  const map = useMap();
  const { getLatestTelemetry, subscribeTelemetry } = useMapState();

  const markersRef = useRef<Map<number, L.Marker>>(new Map());
  const metaRef = useRef<Map<number, string>>(new Map());

  useEffect(() => {
    const syncPositions = () => {
      const { state, fetchedAtMs, geometry, stops, config } =
        getLatestTelemetry();

      if (!state || stops.length === 0) {
        return;
      }

      const endMin = config?.end_min ?? 1320;
      const nowS = simNowS(state, fetchedAtMs, Date.now(), endMin);
      const activeIds = new Set<number>();

      for (const bus of state.buses) {
        const pos = busPosition(bus, geometry, stops, nowS);
        if (!pos) {
          continue;
        }
        activeIds.add(bus.id);

        const capacity = fleetCapacity(bus, config);
        const nearFull = isNearFull(bus.load, capacity);
        const latLng: L.LatLngExpression = [pos[0], pos[1]];
        const metaKey = `${bus.state}|${bus.route}|${bus.stop_idx}|${bus.load}|${capacity}|${nearFull}`;
        let marker = markersRef.current.get(bus.id);

        if (!marker) {
          marker = L.marker(latLng, {
            icon: createBusIcon(bus, capacity),
            title: `Bus #${bus.id} (${bus.state})`,
            zIndexOffset: bus.state === 'running' ? 200 : 100,
          })
            .bindPopup(busPopupHtml(bus, capacity))
            .addTo(map);
          markersRef.current.set(bus.id, marker);
          metaRef.current.set(bus.id, metaKey);
        } else {
          marker.setLatLng(latLng);
          if (metaRef.current.get(bus.id) !== metaKey) {
            marker.setIcon(createBusIcon(bus, capacity));
            marker.setPopupContent(busPopupHtml(bus, capacity));
            metaRef.current.set(bus.id, metaKey);
          }
        }
      }

      for (const [id, marker] of markersRef.current.entries()) {
        if (!activeIds.has(id)) {
          marker.remove();
          markersRef.current.delete(id);
          metaRef.current.delete(id);
        }
      }
    };

    syncPositions();
    const unsub = subscribeTelemetry(syncPositions);
    const timer = globalThis.setInterval(syncPositions, FRAME_MS);

    return () => {
      unsub();
      globalThis.clearInterval(timer);
    };
  }, [map, getLatestTelemetry, subscribeTelemetry]);

  useEffect(() => {
    const markers = markersRef.current;
    const meta = metaRef.current;
    return () => {
      for (const marker of markers.values()) {
        marker.remove();
      }
      markers.clear();
      meta.clear();
    };
  }, []);

  return null;
}
