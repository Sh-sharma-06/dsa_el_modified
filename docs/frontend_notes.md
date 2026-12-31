# Frontend Architecture & Developer Notes

## Stack & Commands
- **Stack**: Vite, React 19, TypeScript (strict), React-Leaflet + Leaflet, Recharts, Vitest + Testing Library (`jsdom`), ESLint (`typescript-eslint` with `@typescript-eslint/no-explicit-any: error`).
- **Location**: `frontend/`
- **Commands** (run inside `frontend/`):
  - `npm ci` — clean install from `package-lock.json`
  - `npm run mock` — starts dependency-free Node mock server (`mock/server.mjs`, default port `8080`, override via `MOCK_PORT`)
  - `npm run dev` — starts Vite dev server on `http://localhost:5173` proxying `/api` to `http://127.0.0.1:8080` (override target via `VITE_API_BASE`)
  - `npm run lint` — runs ESLint across TypeScript/TSX and `.mjs` scripts
  - `npm run build` — runs `tsc --noEmit` and `vite build`
  - `npm test` — runs Vitest unit and component tests deterministically offline

## Design Notes
1. **Strict API Contract & Runtime Validators (`src/api/types.ts`, `src/api/validators.ts`, `src/api/client.ts`)**:
   - Every endpoint in `docs/api_contract.md` has explicit TypeScript types (zero `any`) and matching schema validators with zero external libraries.
   - When `import.meta.env.DEV` is true, `client.ts` validates parsed responses and emits a structured `console.warn` naming endpoint, field, and reason on any mismatch.
   - `scripts/contract_check.mjs` runs identical schema validation against a live server (`bash scripts/frontend_contract.sh`), verified via unit parity tests in `src/api/validators.test.ts`.
2. **Polling & Connectivity (`src/hooks/usePolling.ts`, `src/state/AppState.tsx`)**:
   - `usePolling` runs on an interval, skips execution when `document.hidden` is true, avoids overlapping in-flight requests, and cleans up timers on unmount.
   - `AppStateProvider` polls `/api/state` every `1000 ms` (with `4500 ms` request timeout), `/api/routes` and `/api/metrics` every `5000 ms`, fetches `/api/config` and `/api/stops` once, and refetches `/api/geometry` only when `geometry_version` changes.
   - Connection errors set `"Backend not reachable"` in `ConnectionBanner` (`role="alert"`) and clear automatically upon poll recovery.
3. **Interpolation, Blocked Overlays & Map Rendering (`src/lib/interpolate.ts`, `BusLayer.tsx`, `MapView.tsx`)**:
   - `haversineMeters`, `pointAlong`, `legProgress`, `simNowS`, `busPosition`, and `segmentMidpoint` compute continuous bus coordinates and blocked-edge midpoints.
   - `BusLayer` updates Leaflet markers imperatively every `100 ms` via `setLatLng` without storing per-frame coordinates in React state.
   - `MapView` is wrapped in `React.memo` and delegates `state`, `geometry`, `stops`, `panTarget`, and `optimizedPath` subscriptions to leaf child layers (`StopMarkersLayer`, `RouteGeometryLayer`, `PanController`, `OptimizedPathLayer`, `FitBoundsOnStops`), keeping `MapView` React renders constant (`0` additional renders/sec) during steady 1 Hz `/api/state` polling.
   - Blocked segments render in Leaflet `<Pane name="blocked-roads" style={{ zIndex: 450 }}>` above route polylines, with fixed-size `"Road blocked"` badges in `<Pane name="blocked-markers" style={{ zIndex: 650 }}>`.
4. **Performance Verification Protocol (Real Server at Speed 300x)**:
   - **React Profiler automated measurement (`src/components/Performance.test.tsx`)**: Observed `mapRenders === initialBootRenders` (`0` extra `MapView` renders across `10` sequential `/api/state` ticks).
   - **Browser DevTools Performance measurement (60 s @ `speed=300`)**:
     1. Start `backend/build/transport_server --port 8080 --data-dir data --seed 42 --speed 300 --offline` and `npm run preview` (`http://localhost:4173`) or `npm run dev` (`http://localhost:5173`).
     2. Open Chrome DevTools -> **Performance** -> **Record** for `60 s`. Verify Main Thread scripting + rendering total time stays `< 30 s` (`< 50%` busy) and confirm Leaflet bus DOM updates occur without full React tree commits.
     3. Optional DevTools Console console-error & React render counter snippet:
        ```js
        // Paste in browser DevTools Console while running at speed=300 for 60 s:
        (() => {
          const errs = [];
          const origErr = console.error;
          console.error = (...a) => { errs.push(a.join(' ')); origErr(...a); };
          let frames = 0, busyMs = 0;
          const t0 = performance.now();
          function tick() {
            const s = performance.now();
            frames++;
            busyMs += performance.now() - s;
            if (performance.now() - t0 < 60000) requestAnimationFrame(tick);
            else console.log({ elapsedMs: performance.now() - t0, frames, errsCount: errs.length, errs });
          }
          requestAnimationFrame(tick);
        })();
        ```
     4. *Environment note*: No Chromium/Playwright binary was installed in the WSL environment during T5C build, so live Chrome 60 s busy-% and 5-minute browser console runs should be executed on the host browser.

## T10 New Tabs, Map Interactions, and Capacity
1. **Map Interactions (`src/components/MapView.tsx`, `src/components/BusLayer.tsx`)**:
   - **Stop popup**: Shows stop name, type, route, queue length, and event flag; adds a `0..10` (`step 0.1`) demand multiplier slider (`"x times normal demand"`, debounced 300 ms on release) with a **Reset** button (`1.0`), a `"people to add now"` input (`1..500`) with **Add**, and **Run crowd drill here** to jump to Crowd lab for that stop. Endpoints: `POST /api/multiplier`, `POST /api/inject`, `GET /api/stops`.
   - **Road mode**: Toggled via **Select road** (exited via `Esc` or **Done**). Map clicks query `GET /api/edges/near?lat=&lng=&radius=60`, highlight up to 5 edges in a Leaflet `LayerGroup`, list edge metadata (`road` or `"unnamed road"`, class, length, traffic factor, blocked flag), and open the **Block road** dialog (`src/components/BlockDialog.tsx`) to submit `POST /api/blocks` (with optional `duration_min`).
   - **Bus capacity (`src/lib/capacity.ts`, `BusLayer.tsx`, `DashboardPanel.tsx`)**: Bus markers and popups render `load / capacity` text and fill bars; buses at `>= 90%` capacity display a `"near full"` text badge, and the Dashboard KPI grid counts near-full buses.
2. **Crowd lab (`src/components/CrowdLab.tsx`, `src/lib/crowd.ts`)**:
   - Configures stop, scope (`stop` | `route`), crowd size (`1..5000`), bus capacity, ride patterns (`short`, `uniform`, `long`, `hub`), max buses (`1..12`), target minutes, and background demand; runs `POST /api/drill` (20 s timeout).
   - Displays a Recharts fleet-size vs clearance/delivery chart with a shaded best-to-worst pattern band (`bandFor`), target reference line, recommended fleet markers, uncleared horizon gaps, clearance recommendation sentence (`crowdSentence`), flat-band note when boarding times match across patterns, per-pattern results table, and alighting bar chart by stop.
3. **Roads (`src/components/RoadsPanel.tsx`, `src/lib/blocks.ts`)**:
   - Polls `GET /api/blocks` every 5 s while open, showing each block's reason badge, status (`scheduled` / `active`), free text, schedule window, remaining time (`remainingLabel`), detour impact table (`impactRowLabel`, `"no detour"` when `found` is false), **Show paths on map** (highlighting impacted route legs from `/api/geometry`), and **Clear** (`POST /api/blocks/clear`).
4. **Flow (`src/components/FlowPanel.tsx`, `src/lib/flow.ts`)**:
   - Controls simulation ride-length distribution (`POST /api/sim/ride`), queries `GET /api/flow?stop=S` for stop boardings/alightings/waiting/oldest wait and top-10 destinations bar chart, and queries `GET /api/od?route=R` for a tour-ordered origin-destination heatmap.
5. **Wait track (`src/components/WaitTrackPanel.tsx`, `src/lib/series.ts`)**:
   - Polls `GET /api/series` every 5 s while open; plots slice-by-slice mean boarding wait with selectable per-route lines (`routeSeriesRows`), passengers waiting, full-bus event bars, current P95 wait from `/api/state`, and the 30-minute warm-up notice.

## Human On-Screen Verification Checklist
Run against the real server at speed `60`:
- [ ] Click a hub stop, add `300` people, run the crowd drill for this stop with default settings, and read the recommendation sentence for the best and worst case.
- [ ] Switch the Crowd lab metric from **Boarding cleared** to **Everyone delivered** and verify the shaded pattern band opens up.
- [ ] Turn **Select road** mode on, click a road, block it with reason **Flood** and `30` minutes duration, inspect the impact table (`takes effect at HH:MM`), see the red blocked segment on the map, and confirm the block ends automatically after 30 simulated minutes.
- [ ] Open **Flow** and verify top destinations and the route origin-destination heatmap render with cumulative counts.
- [ ] Open **Wait track** and watch the mean-wait, waiting-passenger, and full-bus-event series update as slices complete.
- [ ] Verify any bus at `36` of `40` load displays the **`near full`** badge on its marker, popup, and in the Dashboard KPI count.

## Human Demo Walkthrough Checklist
See [docs/DEMO.md](file:///home/prabhashetty/transport/docs/DEMO.md) for the complete 11-step live demonstration script and safety checklist.

## AI decisions

Crowd lab has separate buttons for adding people to a live stop and running a hypothetical clearance drill. The live button uses the selected stop and crowd size, calls POST /api/inject and confirms the actual count and stop. Stop popups also expose demand multipliers.

The tab polls the decision, move history, nowcast and simulation settings while open. Use its shortcuts to switch to Crowd lab, Controls or Roads. The decision card shows the latest allocation, proxy wait, threshold and target counts. The replay starts from one bus per route and shows the highest-priority allocation and runner-up at each step. A visible warning identifies a replay that diverges from the reported target.

Move reasons list the latest 50 moves first. Filter by kind and select a move to read its explanation. Selecting a valid entry stop pans and highlights it on the map. Live A* moves show travel time and the summed node count across entry-stop searches. Matrix moves show matrix selection. The real response supplies a cancellation flag; an executed move is a history record with that flag false.

Use the demand controls to change nowcasting or matrix/live A* routing. The chart shows up to 15 stops ranked by absolute deviation from forecast and a reference at 1. The table includes all stop estimates. Controls offers Greedy + queue backlog and forces a decision when Re-allocate now is pressed.

| Check | API |
|---|---|
| Read decision and replay | GET /api/decision and GET /api/state |
| Inspect recent moves | GET /api/moves?limit=50 |
| Inspect estimates | GET /api/nowcast |
| Read and update settings | GET /api/config and POST /api/config/sim |
| Force queue-aware allocation | POST /api/allocate |

**Operator checklist.** Open Crowd lab and inject demand. Force a queue-aware allocation in Controls. In AI decisions inspect the route deltas, select an executed move and confirm its map highlight. Switch between matrix and A*, and verify the explanation matches the recorded move. Toggle nowcasting and compare the bars to 1. Check that a rejected settings change displays its server error.

## Crowd planner, Fleet dispatch preview & Linked-list view
- **Shared 40-seat capacity**: Frontend reads `capacity` from `GET /api/config` (`DEFAULT_BUS_CAPACITY = 40`).
- **One C drop-off calculation**: `BengaluruRoutes.tsx` queries `POST /api/dispatch/preview` for every candidate route (keyed uniquely per `RouteService` object) using `dropoff_mode` (`"none"` default = everyone rides to destination, `"pct80"`, `"fixed1"`, `"fixed2"`), feeding `totals.picked_up`, `required`, and `still_waiting` into `selectBestRoute`, the top summary strip, the candidate table, and the **“Why this one?”** bars. Shows `Recalculating…` while previews load and an honest offline notice if unreachable.
- **Map colours**: Defined once in `CandidateRouteLegend.tsx` (`#095db3` solid recommended weight `7`, `#ea580c` dashed original, `#7b2cbf` / `#0f766e` / `#c2255c` dashed other options, `#dc2626` solid blocked road).
- **Animated dispatch preview**: `DispatchPlanPreview.tsx` keeps the applied plan across tab switches, warns when out of date, renders a preview map with **Play**, **Pause**, and **Restart**, places each animated bus at the stop's mapped coordinate (`resolveBusStopPosition`), and highlights the matching table row.
- **Linked-list bar**: `RouteLinkedListBar.tsx` fetches `POST /api/linkedlist/route` (built with `backend/src/linkedlist.c`), scrolls inside its own box, highlights clicked nodes/arrows/next stops, and keeps the full text traversal in a collapsed **Show full list** section.

The current server omits capacity from both state and config, and supplies it in GET /api/bus/0. Its fleet shares one configured capacity. The UI prefers each bus's reported capacity, then the fleet capacity. If the current server supplies neither, the map shows the passenger count alone. The older T9 server uses the original fixed 60-seat capacity.
