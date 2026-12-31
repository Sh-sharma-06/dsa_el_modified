import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import L from 'leaflet';
import {
  MapContainer,
  Marker,
  Pane,
  Polyline,
  TileLayer,
  useMap,
} from 'react-leaflet';
import { crowdApi } from '../api/crowdClient';
import type {
  GeometryResponse,
  OptimizeResponse,
  RoadBlock,
  RoadEdge,
  StopInfo,
} from '../api/types';
import { routeColor, stopTypeColor } from '../lib/format';
import { segmentMidpoint } from '../lib/interpolate';
import { useMapState } from '../state/AppState';
import { BusLayer } from './BusLayer';
import { formatErrorText } from './CrowdShared';

interface MapToastState {
  kind: 'success' | 'error';
  text: string;
}

const MapToastContext = createContext<{
  mapToast: MapToastState | null;
  setMapToast: (toast: MapToastState | null) => void;
} | null>(null);

function useMapToast() {
  const ctx = useContext(MapToastContext);
  if (!ctx) {
    throw new Error('useMapToast must be used within MapToastProvider');
  }
  return ctx;
}

function MapToastProvider({ children }: { children: React.ReactNode }) {
  const [mapToast, setMapToast] = useState<MapToastState | null>(null);
  const value = useMemo(() => ({ mapToast, setMapToast }), [mapToast]);
  return (
    <MapToastContext.Provider value={value}>
      {children}
    </MapToastContext.Provider>
  );
}

const BENGALURU_CENTER: [number, number] = [12.9716, 77.5946];
const MAX_INJECT_COUNT = 500;
const ROAD_CLASSES = ['primary', 'secondary', 'tertiary', 'other'] as const;

const blockedMarkerIcon = L.divIcon({
  className: 'blocked-marker-icon',
  iconSize: [112, 24],
  iconAnchor: [56, 12],
  html: '<div class="blocked-marker-badge"><span class="blocked-marker-dot" aria-hidden="true"></span><span>Road blocked</span></div>',
});

interface RoadModeContextValue {
  roadMode: boolean;
  toggleRoadMode: () => void;
  exitRoadMode: () => void;
  edges: RoadEdge[];
  setEdges: (edges: RoadEdge[]) => void;
  selectedEdgeId: number | null;
  setSelectedEdgeId: (id: number | null) => void;
  loading: boolean;
  setLoading: (loading: boolean) => void;
  error: unknown;
  setError: (error: unknown) => void;
}

const RoadModeContext = createContext<RoadModeContextValue | null>(null);

function useRoadMode(): RoadModeContextValue {
  const ctx = useContext(RoadModeContext);
  if (!ctx) {
    throw new Error('useRoadMode must be used within RoadModeProvider');
  }
  return ctx;
}

function RoadModeProvider({ children }: { children: React.ReactNode }) {
  const [roadMode, setRoadMode] = useState(false);
  const [edges, setEdges] = useState<RoadEdge[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const exitRoadMode = useCallback(() => {
    setRoadMode(false);
    setEdges([]);
    setSelectedEdgeId(null);
    setLoading(false);
    setError(null);
  }, []);

  const toggleRoadMode = useCallback(() => {
    setRoadMode((prev) => {
      if (prev) {
        setEdges([]);
        setSelectedEdgeId(null);
        setLoading(false);
        setError(null);
        return false;
      }
      return true;
    });
  }, []);

  useEffect(() => {
    if (!roadMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        exitRoadMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [roadMode, exitRoadMode]);

  const value = useMemo<RoadModeContextValue>(
    () => ({
      roadMode,
      toggleRoadMode,
      exitRoadMode,
      edges,
      setEdges,
      selectedEdgeId,
      setSelectedEdgeId,
      loading,
      setLoading,
      error,
      setError,
    }),
    [
      roadMode,
      toggleRoadMode,
      exitRoadMode,
      edges,
      selectedEdgeId,
      loading,
      error,
    ],
  );

  return (
    <RoadModeContext.Provider value={value}>{children}</RoadModeContext.Provider>
  );
}

function FitBoundsOnStops() {
  const { stops } = useMapState();
  const map = useMap();
  const fittedRef = useRef(false);

  useEffect(() => {
    if (fittedRef.current || stops.length === 0) {
      return;
    }
    const bounds = L.latLngBounds(stops.map((stop) => [stop.lat, stop.lng]));
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [24, 24] });
      fittedRef.current = true;
    }
  }, [map, stops]);

  return null;
}

function PanController() {
  const { panTarget } = useMapState();
  const map = useMap();
  const lastSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!panTarget || panTarget.seq === lastSeqRef.current) {
      return;
    }
    lastSeqRef.current = panTarget.seq;
    map.panTo([panTarget.lat, panTarget.lng], { animate: true });
  }, [map, panTarget]);

  return null;
}

interface RouteGeometryLayerInnerProps {
  geometry: GeometryResponse | null;
  routeFilter?: number | null;
}

const RouteGeometryLayerInner = memo(
  function RouteGeometryLayerInner({ geometry, routeFilter = null }: RouteGeometryLayerInnerProps) {
    if (!geometry) {
      return null;
    }
    const visibleLegs =
      routeFilter === null
        ? geometry.legs
        : geometry.legs.filter((leg) => leg.route === routeFilter);
    return (
      <>
        {visibleLegs.map((leg) => (
          <Polyline
            key={`leg-${leg.route}-${leg.leg}`}
            positions={leg.path}
            pathOptions={{
              color: routeColor(leg.route),
              weight: routeFilter !== null ? 5 : 3,
              opacity: routeFilter !== null ? 1 : 0.85,
            }}
          />
        ))}
        <Pane name="blocked-roads" style={{ zIndex: 450 }}>
          {geometry.blocked.map((seg, idx) => (
            <Polyline
              key={`blocked-line-${idx}`}
              positions={seg}
              pathOptions={{
                color: '#dc2626',
                weight: 6,
                opacity: 1,
                dashArray: '6 4',
              }}
            />
          ))}
        </Pane>
        <Pane name="blocked-markers" style={{ zIndex: 650 }}>
          {geometry.blocked.map((seg, idx) => (
            <Marker
              key={`blocked-marker-${idx}`}
              position={segmentMidpoint(seg)}
              icon={blockedMarkerIcon}
              zIndexOffset={1000}
            />
          ))}
        </Pane>
      </>
    );
  },
  (prev, next) =>
    prev.geometry?.version === next.geometry?.version &&
    prev.geometry?.blocked.length === next.geometry?.blocked.length &&
    (prev.geometry === null) === (next.geometry === null),
);

function RouteGeometryLayer({ routeFilter = null }: { routeFilter?: number | null }) {
  const { geometry } = useMapState();
  return <RouteGeometryLayerInner geometry={geometry} routeFilter={routeFilter} />;
}

function SelectedBlockDetourLayerInner({
  block,
  geometry,
}: {
  block: RoadBlock | null;
  geometry: GeometryResponse | null;
}) {
  if (!block || !geometry) {
    return null;
  }
  const legs = block.impact
    .map((row) =>
      geometry.legs.find((l) => l.route === row.route && l.leg === row.leg),
    )
    .filter((l): l is NonNullable<typeof l> => Boolean(l && l.path.length > 0));

  if (legs.length === 0) {
    return null;
  }

  return (
    <Pane name="block-detours" style={{ zIndex: 500 }}>
      {legs.map((leg) => (
        <Polyline
          key={`detour-${block.block_id}-${leg.route}-${leg.leg}-${geometry.version}`}
          positions={leg.path}
          pathOptions={{
            color: '#f59e0b',
            weight: 6,
            opacity: 0.92,
          }}
        />
      ))}
    </Pane>
  );
}

function SelectedBlockDetourLayer() {
  const { selectedBlock, geometry } = useMapState();
  return (
    <SelectedBlockDetourLayerInner block={selectedBlock} geometry={geometry} />
  );
}

function OptimizedPathLayerInner({
  pathData,
}: {
  pathData: OptimizeResponse | null;
}) {
  if (!pathData) {
    return null;
  }
  const primaryPath = pathData.astar?.path ?? pathData.dijkstra?.path ?? null;
  const secondaryPath =
    pathData.astar && pathData.dijkstra ? pathData.dijkstra.path : null;

  return (
    <>
      {secondaryPath && secondaryPath.length > 0 && (
        <Polyline
          positions={secondaryPath}
          pathOptions={{
            color: '#6366f1',
            weight: 6,
            opacity: 0.5,
            dashArray: '8 6',
          }}
        />
      )}
      {primaryPath && primaryPath.length > 0 && (
        <Polyline
          positions={primaryPath}
          pathOptions={{
            color: '#16a34a',
            weight: 4,
            opacity: 0.95,
          }}
        />
      )}
    </>
  );
}

function OptimizedPathLayer() {
  const { optimizedPath } = useMapState();
  return <OptimizedPathLayerInner pathData={optimizedPath} />;
}

interface StopPopupHandle {
  root: HTMLDivElement;
  updateDynamic: (stop: StopInfo, waiting: number) => void;
  cleanup: () => void;
}

function createStopPopupHandle(
  initialStop: StopInfo,
  initialWaiting: number,
  callbacks: {
    refreshStops: () => Promise<void>;
    pollStateNow: () => Promise<void>;
    openCrowdDrillForStop: (idx: number) => void;
    showToast: (kind: 'success' | 'error', text: string) => void;
  },
): StopPopupHandle {
  let currentStop = initialStop;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSentMult = initialStop.multiplier ?? 1;
  let isInteracting = false;

  const root = document.createElement('div');
  root.className = 'popup-card';

  const titleEl = document.createElement('strong');
  titleEl.textContent = initialStop.name;
  const typeEl = document.createElement('div');
  const routeEl = document.createElement('div');
  const queueEl = document.createElement('div');
  const eventEl = document.createElement('div');

  const multWrap = document.createElement('div');
  multWrap.className = 'popup-section';
  const multLabel = document.createElement('label');
  const multText = document.createElement('span');
  const multSlider = document.createElement('input');
  multSlider.type = 'range';
  multSlider.min = '0';
  multSlider.max = '10';
  multSlider.step = '0.1';
  multSlider.value = String(lastSentMult);
  multSlider.setAttribute('aria-label', 'x times normal demand');

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.textContent = 'Reset';

  multLabel.append(multText, multSlider);
  multWrap.append(multLabel, resetBtn);

  const injectWrap = document.createElement('div');
  injectWrap.className = 'popup-section';
  const injectLabel = document.createElement('label');
  const injectText = document.createElement('span');
  injectText.textContent = 'people to add now';
  const injectInput = document.createElement('input');
  injectInput.type = 'number';
  injectInput.min = '1';
  injectInput.max = String(MAX_INJECT_COUNT);
  injectInput.value = '50';
  injectInput.setAttribute('aria-label', 'people to add now');

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.textContent = 'Add';

  injectLabel.append(injectText, injectInput);
  injectWrap.append(injectLabel, addBtn);

  const drillBtn = document.createElement('button');
  drillBtn.type = 'button';
  drillBtn.textContent = 'Run crowd drill here';

  root.append(
    titleEl,
    typeEl,
    routeEl,
    queueEl,
    eventEl,
    multWrap,
    injectWrap,
    drillBtn,
  );

  const setMultLabel = (val: number) => {
    multText.textContent = `${val.toFixed(1)}x times normal demand`;
  };

  const commitMultiplier = async (val: number) => {
    try {
      await crowdApi.multiplier({ stop: currentStop.idx, mult: val });
      lastSentMult = val;
      await callbacks.refreshStops();
      callbacks.showToast(
        'success',
        `Set ${currentStop.name} demand multiplier to ${val.toFixed(1)}x`,
      );
    } catch (err: unknown) {
      callbacks.showToast('error', formatErrorText(err));
    }
  };

  const scheduleMultiplier = () => {
    const val = Number(multSlider.value);
    setMultLabel(val);
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      isInteracting = false;
      void commitMultiplier(val);
    }, 300);
  };

  multSlider.addEventListener('pointerdown', () => {
    isInteracting = true;
  });
  multSlider.addEventListener('input', () => {
    isInteracting = true;
    setMultLabel(Number(multSlider.value));
  });
  multSlider.addEventListener('change', scheduleMultiplier);
  multSlider.addEventListener('mouseup', scheduleMultiplier);
  multSlider.addEventListener('pointerup', scheduleMultiplier);
  multSlider.addEventListener('keyup', scheduleMultiplier);

  resetBtn.addEventListener('click', () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    isInteracting = false;
    multSlider.value = '1';
    setMultLabel(1);
    void commitMultiplier(1);
  });

  addBtn.addEventListener('click', () => {
    const raw = Number(injectInput.value);
    if (!Number.isInteger(raw) || raw < 1 || raw > MAX_INJECT_COUNT) {
      callbacks.showToast(
        'error',
        `invalid_argument: Enter an integer between 1 and ${MAX_INJECT_COUNT}`,
      );
      return;
    }
    addBtn.disabled = true;
    void crowdApi
      .inject(currentStop.idx, raw)
      .then(async (res) => {
        callbacks.showToast(
          'success',
          `Added ${res.count} people at ${currentStop.name}`,
        );
        await callbacks.pollStateNow();
      })
      .catch((err: unknown) => {
        callbacks.showToast('error', formatErrorText(err));
      })
      .finally(() => {
        addBtn.disabled = false;
      });
  });

  drillBtn.addEventListener('click', () => {
    callbacks.openCrowdDrillForStop(currentStop.idx);
  });

  const updateDynamic = (stop: StopInfo, waiting: number) => {
    currentStop = stop;
    titleEl.textContent = stop.name;
    typeEl.textContent = `Type: ${stop.type}`;
    routeEl.textContent = `Route: ${stop.route >= 0 ? `R${stop.route + 1}` : 'Depot / Unassigned'}`;
    queueEl.textContent = `Queue length: ${waiting}`;
    eventEl.textContent = `Event flag: ${stop.event_active ? 'Active' : 'None'}`;
    if (!isInteracting && debounceTimer === null) {
      const m = stop.multiplier ?? 1;
      multSlider.value = String(m);
      setMultLabel(m);
      lastSentMult = m;
    }
  };

  updateDynamic(initialStop, initialWaiting);

  return {
    root,
    updateDynamic,
    cleanup: () => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
    },
  };
}

function StopMarkersLayer({ routeFilter = null }: { routeFilter?: number | null }) {
  const map = useMap();
  const {
    stops,
    selectedStopIdx,
    getLatestTelemetry,
    subscribeTelemetry,
    refreshStops,
    pollStateNow,
    openCrowdDrillForStop,
  } = useMapState();
  const { setMapToast } = useMapToast();
  const markersRef = useRef<
    Map<number, { marker: L.CircleMarker; popup: StopPopupHandle }>
  >(new Map());

  const showToast = useCallback(
    (kind: 'success' | 'error', text: string) => {
      setMapToast({ kind, text });
    },
    [setMapToast],
  );

  useEffect(() => {
    const markers = markersRef.current;
    const { state } = getLatestTelemetry();
    const qMap = new Map<number, number>();
    if (state) {
      for (const q of state.queues) {
        qMap.set(q.stop, q.waiting);
      }
    }

    const active = new Set<number>();
    const visibleStops =
      routeFilter === null ? stops : stops.filter((s) => s.route === routeFilter);
    for (const stop of visibleStops) {
      active.add(stop.idx);
      const isSelected = selectedStopIdx === stop.idx;
      const style: L.CircleMarkerOptions = {
        radius: isSelected ? 9 : stop.type === 'hub' ? 7 : 5,
        color: isSelected ? '#0f172a' : '#ffffff',
        weight: isSelected ? 2.5 : 1.5,
        fillColor: stopTypeColor(stop.type),
        fillOpacity: 0.92,
      };
      const waiting = qMap.get(stop.idx) ?? 0;

      const existing = markers.get(stop.idx);
      if (!existing) {
        const popup = createStopPopupHandle(stop, waiting, {
          refreshStops,
          pollStateNow,
          openCrowdDrillForStop,
          showToast,
        });
        const marker = L.circleMarker([stop.lat, stop.lng], style)
          .bindPopup(popup.root)
          .addTo(map);
        markers.set(stop.idx, { marker, popup });
      } else {
        existing.marker.setLatLng([stop.lat, stop.lng]);
        existing.marker.setStyle(style);
        existing.popup.updateDynamic(stop, waiting);
      }
    }

    for (const [idx, entry] of markers.entries()) {
      if (!active.has(idx)) {
        entry.popup.cleanup();
        entry.marker.remove();
        markers.delete(idx);
      }
    }
  }, [
    map,
    stops,
    routeFilter,
    selectedStopIdx,
    getLatestTelemetry,
    refreshStops,
    pollStateNow,
    openCrowdDrillForStop,
    showToast,
  ]);

  useEffect(() => {
    const syncQueues = () => {
      const { state: latestState, stops: latestStops } = getLatestTelemetry();
      if (!latestState) return;
      const qMap = new Map<number, number>();
      for (const q of latestState.queues) {
        qMap.set(q.stop, q.waiting);
      }
      for (const stop of latestStops) {
        const entry = markersRef.current.get(stop.idx);
        if (entry) {
          entry.popup.updateDynamic(stop, qMap.get(stop.idx) ?? 0);
        }
      }
    };

    const unsub = subscribeTelemetry(syncQueues);
    return unsub;
  }, [getLatestTelemetry, subscribeTelemetry]);

  useEffect(() => {
    const markers = markersRef.current;
    return () => {
      for (const entry of markers.values()) {
        entry.popup.cleanup();
        entry.marker.remove();
      }
      markers.clear();
    };
  }, []);

  return null;
}

function RoadModeMapLayer() {
  const map = useMap();
  const { graph, ensureGraphLoaded } = useMapState();
  const { setMapToast } = useMapToast();
  const {
    roadMode,
    edges,
    setEdges,
    selectedEdgeId,
    setSelectedEdgeId,
    setLoading,
    setError,
  } = useRoadMode();
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    const group = L.layerGroup().addTo(map);
    layerGroupRef.current = group;
    return () => {
      group.clearLayers();
      group.remove();
      layerGroupRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    if (!roadMode) return;
    void ensureGraphLoaded();

    const onClick = (e: L.LeafletMouseEvent) => {
      const reqId = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      void crowdApi
        .near(e.latlng.lat, e.latlng.lng, 60)
        .then((res) => {
          if (reqId !== requestSeqRef.current) return;
          const top5 = res.edges.slice(0, 5);
          setEdges(top5);
          setSelectedEdgeId(top5[0]?.edge ?? null);
        })
        .catch((err: unknown) => {
          if (reqId !== requestSeqRef.current) return;
          setEdges([]);
          setSelectedEdgeId(null);
          setError(err);
          setMapToast({ kind: 'error', text: formatErrorText(err) });
        })
        .finally(() => {
          if (reqId === requestSeqRef.current) {
            setLoading(false);
          }
        });
    };

    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      requestSeqRef.current += 1;
    };
  }, [
    map,
    roadMode,
    ensureGraphLoaded,
    setEdges,
    setSelectedEdgeId,
    setLoading,
    setError,
    setMapToast,
  ]);

  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!roadMode || edges.length === 0) return;

    for (const edge of edges.slice(0, 5)) {
      const isSelected = edge.edge === selectedEdgeId;
      const color = isSelected ? '#dc2626' : '#0284c7';
      const fromNode = graph?.nodes[edge.from];
      const toNode = graph?.nodes[edge.to];
      if (fromNode && toNode) {
        L.polyline(
          [
            [fromNode[0], fromNode[1]],
            [toNode[0], toNode[1]],
          ],
          {
            color,
            weight: isSelected ? 7 : 5,
            opacity: 0.9,
          },
        ).addTo(group);
      }
      L.circleMarker([edge.lat, edge.lng], {
        radius: isSelected ? 7 : 5,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 1,
      }).addTo(group);
    }
  }, [roadMode, edges, selectedEdgeId, graph]);

  return null;
}

function RoadModeOverlay() {
  const { openBlockDialog } = useMapState();
  const {
    roadMode,
    toggleRoadMode,
    exitRoadMode,
    edges,
    selectedEdgeId,
    setSelectedEdgeId,
    loading,
    error,
  } = useRoadMode();

  const selectedEdge = edges.find((e) => e.edge === selectedEdgeId) ?? null;

  return (
    <>
      <div className="map-mode-bar">
        <button
          type="button"
          className={`action-btn ${roadMode ? 'action-btn--primary' : ''}`}
          aria-pressed={roadMode}
          onClick={toggleRoadMode}
        >
          Select road
        </button>
      </div>

      {roadMode && (
        <aside
          className="road-picker"
          aria-label="Nearby road edges"
          data-testid="road-picker"
        >
          <div className="panel-header-row">
            <strong>Select road (Esc to exit)</strong>
            <button
              type="button"
              className="action-btn"
              onClick={exitRoadMode}
            >
              Done
            </button>
          </div>
          <p className="muted-text">
            Click anywhere on the map to list up to 5 nearby road edges within
            60 m.
          </p>

          {loading && <p role="status">Finding nearby roads…</p>}
          {Boolean(error) && (
            <p role="alert" className="error-text">
              {formatErrorText(error)}
            </p>
          )}
          {!loading && !error && edges.length === 0 && (
            <p className="muted-text">No road edges selected yet.</p>
          )}

          {edges.length > 0 && (
            <ul className="road-edge-list">
              {edges.map((edge) => {
                const roadName = edge.road.trim() || 'unnamed road';
                const classLabel =
                  ROAD_CLASSES[edge.class] ?? `class ${edge.class}`;
                return (
                  <li key={edge.edge} className="road-edge-item">
                    <label>
                      <input
                        type="radio"
                        name="selected-road-edge"
                        checked={selectedEdgeId === edge.edge}
                        onChange={() => setSelectedEdgeId(edge.edge)}
                      />
                      <span>
                        <strong>{roadName}</strong> · class {edge.class} (
                        {classLabel}) · {Math.round(edge.length_m)} m · factor{' '}
                        {edge.factor.toFixed(2)} ·{' '}
                        {edge.blocked ? 'blocked' : 'open'}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="btn-row">
            <button
              type="button"
              className="action-btn action-btn--primary"
              disabled={!selectedEdge}
              onClick={() => {
                if (selectedEdge) openBlockDialog(selectedEdge);
              }}
            >
              Block this road
            </button>
          </div>
        </aside>
      )}
    </>
  );
}

function MapToastOverlay() {
  const { mapToast, setMapToast } = useMapToast();
  if (!mapToast) return null;
  return (
    <div
      role={mapToast.kind === 'error' ? 'alert' : 'status'}
      data-testid="map-toast"
      className={`map-toast toast toast--${mapToast.kind}`}
    >
      <span>{mapToast.text}</span>
      <button
        type="button"
        className="toast__close"
        onClick={() => setMapToast(null)}
        aria-label="Dismiss map notification"
      >
        x
      </button>
    </div>
  );
}

/**
 * Interactive Leaflet map wrapped in React.memo and decoupled from 1 Hz state
 * updates so polling does not trigger React commits in the map tree.
 */
function MapResizeInvalidator() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => map.invalidateSize())
        : null;
    ro?.observe(container);
    const t = window.setTimeout(() => map.invalidateSize(), 120);
    return () => {
      ro?.disconnect();
      window.clearTimeout(t);
    };
  }, [map]);
  return null;
}

function FitBoundsOnRouteFilter({ routeFilter }: { routeFilter: number | null }) {
  const map = useMap();
  const { geometry, stops } = useMapState();
  const prevRef = useRef<number | null>(null);
  useEffect(() => {
    if (prevRef.current === routeFilter) return;
    prevRef.current = routeFilter;
    const pts: L.LatLngTuple[] = [];
    if (routeFilter !== null && geometry) {
      for (const leg of geometry.legs) {
        if (leg.route === routeFilter) {
          for (const p of leg.path) pts.push(p);
        }
      }
    } else if (stops.length > 0) {
      for (const s of stops) pts.push([s.lat, s.lng]);
    }
    if (pts.length > 1) {
      map.fitBounds(L.latLngBounds(pts), { padding: [32, 32], maxZoom: 15 });
    }
  }, [map, routeFilter, geometry, stops]);
  return null;
}

export const MapView = memo(function MapView({
  routeFilter = null,
  compactMarkers = false,
}: {
  routeFilter?: number | null;
  compactMarkers?: boolean;
} = {}) {
  return (
    <div className="map-wrapper" data-testid="map-view">
      <MapToastProvider>
        <RoadModeProvider>
          <MapContainer
            center={BENGALURU_CENTER}
            zoom={12}
            className="leaflet-container-root"
          >
            <TileLayer
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              attribution="© OpenStreetMap contributors"
            />
            <MapResizeInvalidator />
            <FitBoundsOnStops />
            <FitBoundsOnRouteFilter routeFilter={routeFilter} />
            <PanController />
            <RouteGeometryLayer routeFilter={routeFilter} />
            <SelectedBlockDetourLayer />
            <OptimizedPathLayer />
            <StopMarkersLayer routeFilter={routeFilter} />
            <RoadModeMapLayer />
            <BusLayer routeFilter={routeFilter} compactMarkers={compactMarkers} />
          </MapContainer>
          <RoadModeOverlay />
          <MapToastOverlay />
        </RoadModeProvider>
      </MapToastProvider>
    </div>
  );
});
