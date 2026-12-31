# Smart Public Transport Fleet & Route Optimization System

A C11 simulation and optimization engine paired with a scikit-learn ML demand pipeline and a React 19 + TypeScript + Leaflet dashboard for Bengaluru bus crowd planning and fleet dispatch.

## Architecture Overview
- **C11 Core & HTTP Server (`backend/`)**: Custom generic data structures (`LinkedList`, `Stack`, `Queue`, `Tree`, `Heap`, `AVL`, `HashTable`), OSM graph & Tarjan SCC extractor, A* / Dijkstra routing, crowd-planner branch ranking (`planner.c`), `RouteManager` atomic detour/undo stack, diurnal/live TomTom traffic proxy (`/api/traffic/flow`), Poisson demand & RF inference engine, discrete-event fleet simulator with per-bus stop timelines, isolated same-seed dispatch replay, multi-seed paired evaluator, and CivetWeb REST API server (`transport_server`).
- **ML Pipeline (`ml/`)**: Python scikit-learn `RandomForestRegressor` training, deterministic export to `data/demand_rf.txt`, synthetic peak-hour queue scenario generator (`train_peak_crowds.py`), and golden parity predictions verified in C within `1e-6`.
- **Interactive UI (`frontend/`)**: Vite + React 19 + TypeScript + Leaflet dashboard organized around two primary 3-column screens (**Crowd planner** and **Fleet optimization**) plus the **Data structures** inspector tab. Responsive stacking (`question → answer → map → inputs → how it works`) below `1000px`.

## First-Time Setup & Quick Start
```bash
# 1. Install backend C dependencies (Ubuntu/Debian)
sudo apt-get update
sudo apt-get install -y gcc make pkg-config libcurl4-openssl-dev libcjson-dev libcivetweb-dev

# 2. Optional: Python ML venv (only needed to retrain models)
python3 -m venv ~/venvs/transport
~/venvs/transport/bin/pip install -r ml/requirements.txt

# 3. Install frontend dependencies
cd frontend && npm ci && cd ..

# 4. Run tests, lint, and production build
cd backend && make test && make server && cd ..
cd frontend && npm test && npm run lint && npm run build && cd ..

# 5. Start the C backend server (port 8080) from inside backend/ so backend/.env is read
cd backend && ./build/transport_server --port 8080 --data-dir ../data --seed 42 --offline

# 6. In a second terminal, start the frontend UI on http://localhost:5173
cd frontend && npm run dev
```

Or run the frontend standalone with the animated mock server (`npm run mock` inside `frontend/`).

## TomTom API Key Setup (Optional Live Traffic)
Live traffic flow lookups are proxied by the **C backend** (`GET /api/traffic/flow?point=<lat>,<lng>`), so the API key stays strictly server-side and never reaches the browser.

1. Copy `backend/.env.example` to `backend/.env` (never commit `backend/.env`).
2. Add your key:
   ```env
   TOMTOM_API_KEY=your_tomtom_key_here
   ```
3. Start `./build/transport_server` from inside `backend/` on port `8080` (without `--paused`) so `backend/.env` is read cleanly; it logs `TomTom key: found` or `TomTom key: missing` at startup without printing the key. Omit `--offline` if you also want live corridor polling inside the simulation.

If no TomTom reading is available for a route in the Crowd planner, the planner assumes **18 km/h** and labels the travel time **`estimated, no live traffic`**. Any road explicitly reported as closed by TomTom stays excluded.

## What Is Real vs. Simulated
| Component | Source / Status | Notes |
| --- | --- | --- |
| BMTC services & stop coordinates | **REAL** | Published GTFS routes in `frontend/public/bmtc-services.json` and `bmtc-stop-points.json` |
| Map tiles & road network | **REAL** | OpenStreetMap contributors |
| Midpoint traffic speeds & closures | **REAL** (when key set) | TomTom Traffic Flow via C backend `GET /api/traffic/flow`; otherwise **18 km/h estimate** |
| Crowd planner sliders | **USER INPUT** | Manual waiting counts per stop (not labeled simulated) |
| Peak-hour crowd scenarios | **SIMULATED** | Wednesday queues in `peakCrowds.json` from BMTC schedules + synthetic training counts |
| Fleet simulation, queues & drop-offs | **SIMULATED** | C11 discrete-event engine (`40` seats/bus default, exposed by `/api/config`); all drop-off counts are computed in C (`dispatch_step_stop`) with **Everyone rides to the destination** (`"none"`) as default, alongside `80% get off (rounded)`, `1 person gets off`, and `2 people get off` |
| A* path choice & spare-bus advice | **LOGIC** | Lexicographic A* (`planner.c`), arrival-time seat filtering, multi-bus assignment (1–3), max-wait > 20 min toggle, bunching hold preview |
| Dispatch replay | **SIMULATED** | Two isolated copies of the same scenario (same seed); never mutates live state |
| CSV passenger-count import | **USER INPUT** | Validates `stop, direction, time, boardings` and compares against read-only synthetic demand |

## Key API Endpoints (Added/Updated)
- `POST /api/planner/route` — Lexicographic A* route ranking using backend `Graph`, `Heap`, and `find_path`.
- `POST /api/dispatch/preview` — Sequential planner-path dispatch preview computed in C (`dispatch_step_stop`, 40-seat default, drop-off modes `"none"` default, `"pct80"`, `"fixed1"`, `"fixed2"`). Never modifies the live simulation.
- `POST /api/linkedlist/route` — Builds a real `LinkedList` (`backend/src/linkedlist.c`) from any planner path's stops and returns its head-to-tail traversal (`A (head) → ... → B (tail) → NULL`).
- `GET /api/traffic/flow?point=<lat>,<lng>` — Server-side TomTom proxy (`speed`, `closed`).
- `POST /api/replay/compare` — Isolated same-seed before-and-after dispatch replay (`baseline` vs `with_spare`).
- `GET /api/bus/:id/timeline` — Per-bus stop-by-stop timeline (`onboard_before`, `got_off` simulated, `boarded`, `left_waiting`).

## Screenshots
> Add local `1440 × 900` captures at the paths below:

| Screen | File |
| --- | --- |
| Crowd planner | `docs/screenshots/crowd-planner.png` |
| Fleet optimization | `docs/screenshots/fleet-optimization.png` |

## CI
GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on pushes and pull requests:
- **Frontend:** `npm ci`, `npm test`, `npm run lint`, `npm run build`
- **Backend:** `make test`, `make server`

## Documentation & Results
- Setup & operations: [docs/SETUP.md](docs/SETUP.md)
- System architecture & data-structure map: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Quantitative results bundle: [docs/RESULTS.md](docs/RESULTS.md)
- Live 8-step demo script: [docs/DEMO.md](docs/DEMO.md)
- REST contract & frontend notes: [docs/api_contract.md](docs/api_contract.md), [docs/frontend_notes.md](docs/frontend_notes.md)
- Data & library credits: [docs/ATTRIBUTION.md](docs/ATTRIBUTION.md)

## Known Limitations
- **Scope & simulation assumptions**: Evaluation runs on a single Bengaluru network (`60` stops, `6` routes, `36` buses) and on weekdays only (`DAY_WEEKDAY`). Arrivals, passenger behavior, and baseline diurnal traffic are simulated; live TomTom flow telemetry overlays only 8 mapped corridors when enabled.
- **No undocumented transfers**: The Crowd planner chooses among published direct BMTC services and shared road sections without inventing arbitrary street detours or transfer schedules.
- **Rain-event anomaly-detector predictor**: In `rain-event` (evaluated with `3` reserve buses, whereas `normal` and `breakdown` use `0` reserve buses), `fixed_equal`, `fixed_proportional`, and `greedy_marginal_oracle` use the true demand model (`predictor = NULL`) for anomaly detection, `greedy_spec_ma` and `greedy_marginal_ma` use the moving average, and `greedy_marginal_rf` uses the random forest — confounding cross-policy comparisons in `rain-event`. Scenario means should not be compared across scenarios because reserve bus counts differ.
- **Sensitivity plateau at high hysteresis**: In `normal`, hysteresis `0.10` and `0.25` applied zero moves over `30` seeds, so the reallocation interval (`30` vs `60` min) has no effect (moves were not counted in `rain-event`). The no-move mean (`773.62` s) was lower than the default (`788.12` s), not tested pairwise.
- **In-flight HTTP shutdown**: Server shutdown during an active HTTP request handler was not shown to be tested.
- **Live browser measurements**: Browser DevTools 60 s Performance main-thread busy-% and 5-minute console error checks count as verified only if supplied by a desktop browser run (no headless Chromium/Playwright binary was installed in this environment).
