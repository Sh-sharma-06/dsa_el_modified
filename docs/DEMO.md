# Live Operations Demo Script (`docs/DEMO.md`)

## Pre-Demo Launch
Start the C backend inside `backend/` so `backend/.env` is read, on port `8080`, with fixed seed (`42`), no `--paused`, and explicit offline or live mode:
```bash
# Terminal 1 (Backend, inside backend/)
cd backend
./build/transport_server --port 8080 --data-dir ../data --seed 42 --offline
```
```bash
# Terminal 2 (Frontend UI)
cd frontend
npm run dev
```
Open `http://localhost:5173`.

---

## 11-Step Walkthrough

### 1. Start Normal Operation
- **Clicks**: Confirm the topbar shows `06:00`, `Paused`, `fixed_equal`, and the `Simulated` (or `Live`) badge. In **Controls** (or topbar), click **Start**.
- **What the audience must see**: All 6 color-coded Bengaluru routes, 60 stop markers by land-use type (`hub`, `office`, `market`, `residential`), and numbered bus pills moving smoothly every `100 ms` along road polylines, with footer attribution (`OpenStreetMap contributors`, `Simulated demand`, and `TomTom live traffic` when online).

### 2. Jump to 08:00 Morning Rush & Switch to Greedy Marginal
- **Clicks**: Open the **Controls** tab -> enter `08:00` in **Seek (HH:MM)** -> click **Seek** -> select `300x` speed -> click **Resume**. Switch back to **Dashboard** for 5 seconds, then return to **Controls** -> select policy **`greedy_marginal`** (predictor **`ma`** or **`rf`**) -> click **Re-allocate now**.
- **What the audience must see**: Waiting queues grow sharply on morning commuter stops (`Top 15 Longest Stop Queues` bar chart updates in place), the **Route Priority Board** ranks high-demand corridors (`R4`, `R2` at top in heap order), and clicking **Re-allocate now** shifts idle capacity toward high-priority routes cleanly via the allocation table and toast confirmation.

### 3. Rain On
- **Clicks**: In **Controls**, click **Rain On**.
- **What the audience must see**: Toast confirms scheduling at the next 15-minute slice (`time_min`); once active, `rain` appears in the topbar pill and road speeds slow, driving higher wait times and queue build-up.

### 4. Block a Road
- **Clicks**: In **Controls**, pick `Block Route` (e.g., `R1`) and `Leg 0` -> click **Block Road**.
- **What the audience must see**:
  - A toast appears showing the scheduled slice time (`Road block scheduled — applies at HH:MM (<time_min> min)`).
  - Once the simulation crosses that 15-minute slice, `geometry_version` increments, the map **automatically pans** to the blocked midpoint, a **red dashed line** renders **above** the route polylines, and a fixed-size **`Road blocked`** red badge marks its exact midpoint cleanly at every zoom level.
  - Rerouted geometry detours around the blocked segment while the **Undo Stack** lists the new ChangeSet at `TOP`.

### 5. Undo
- **Clicks**: Switch briefly to **Data structures -> History (Stack)** to highlight `TOP`, then return to **Controls** and click **Undo**.
- **What the audience must see**: Toast reports the undone action (`history_size` decrements), the `TOP` item is popped from the history stack, the red blocked segment and `Road blocked` marker disappear from the map, and routes restore.

### 6. Breakdown & Recovery
- **Clicks**: In **Controls**, pick an active bus (e.g., `Bus 0`) -> click **Breakdown**. Wait one slice, inspect **Dashboard -> Fleet Allocation**, then optionally click **Repair**.
- **What the audience must see**: Bus pill changes color and status text to **`broken`** and pauses on screen; the allocation table reflects `Broken / out of service` and reserve pool updates.

### 7. Hub Demand Burst & Anomaly Alert
- **Clicks**: In **Controls**, choose a hub stop under **Inject Stop**, set **Count** to `250`, click **Inject Burst** (and optionally **Event On**). Open the **Demand** tab -> click the new anomaly alert card at the bottom.
- **What the audience must see**:
  - The 24h **Demand** chart shows the `Now` vertical line, observed spike vs oracle/RF, and the visible note confirming **the moving average ignores events**.
  - Clicking the alert selects that stop in the Demand dropdown, highlights the stop marker, and **pans the map** straight to the affected hub.

### 8. Scientific Comparison Page
- **Clicks**: Open the **Comparison** tab (scroll through Scenarios, Cold-Start Holdout, Anomaly Thresholds, Random Forest MAE, and the disclaimer box).
- **What the audience must see**:
  - Paired multi-seed scenario bar charts (`± 1 SD`) with paired wait differences, 95% confidence intervals, W/T/L counts, and explicit **`significant`** vs **`inconclusive`** verdicts relative to `fixed_equal` (zero bare percentages).
  - Cold-start unseen holdout advantage of Random Forest over Moving Average and per-band OLS.
  - Anomaly detector precision vs delay tradeoff across `z = 3..5`.
  - Fixed **Simulation Assumptions & Scope** disclaimer explicitly scoping results to simulated arrivals/demand.

### 9. Add a Crowd at a Hub & Run the Drill
- **Clicks**: On the map, click a hub stop marker (e.g., **Khodays Circle** or **Kempegowda Bus Station**), enter `300` in **people to add now**, click **Add**, then click **Run crowd drill here**. In **Crowd lab**, keep the default settings (`This stop`, `300`, capacity `40`, `short`/`uniform`/`long`, max `8` buses, `30` min target) and click **Run drill**. Toggle **Clearance metric** between **Boarding cleared** and **Everyone delivered**.
- **What the audience must see**:
  - The queue at the hub jumps by `300`; **Boarding cleared** shows identical times across `short`, `uniform`, and `long` with the flat-band explanatory note, plus the best/worst case sentence and fixed-fleet disclaimer.
  - Switching to **Everyone delivered** opens the shaded pattern band (`short` finishes earlier than `long`) and updates the sentence and recommended fleet markers.

### 10. Block a Road (`flood`, 30 min), Impact Table & Automatic End
- **Clicks**: Click **Select road** on the map, click near a corridor road, choose an edge from the nearby-roads list, and click **Block this road**. Select reason **Flood**, enter an optional note, choose **Timed duration** `30` minutes, and click **Submit**. Close the dialog and open the **Roads** tab.
- **What the audience must see**:
  - The dialog shows `takes effect at HH:MM` and the per-leg A* detour impact table (delta in minutes, or `no detour` if unreachable).
  - In **Roads**, the block transitions from `scheduled` to `active` with its countdown (`30 min remaining`), **Show paths on map** highlights affected route legs, a red dashed segment + `Road blocked` badge appears on the map, and after 30 simulated minutes the block expires automatically.

### 11. Inspect Destinations & OD Heatmap in the Flow Tab
- **Clicks**: Open the **Flow** tab, select the hub stop under **Stop flow & destinations**, and select its route under **Origin-destination matrix**. Optionally switch **Ride length pattern** (e.g., `short` vs `long` or `fixed`).
- **What the audience must see**:
  - Lifetime `Boarded`, `Alighted`, `Waiting`, and `Oldest wait` KPIs alongside the **Where people get down (top 10)** bar chart.
  - The tour-ordered origin-destination heatmap colored by count with the maximum legend and note that counts accrue cumulatively from simulation start.

---

## Demo Day Safety Checklist
- [ ] Start backend with cached OSM road graph (`--data-dir data` -> reads `data/graph_cache.txt`, avoiding Overpass network stalls).
- [ ] Rehearse the full walkthrough with **`--offline`** enabled so poor venue Wi-Fi cannot disrupt telemetry.
- [ ] Pin **`--seed 42`** so queues, anomalies, and bus positions match rehearsed timings cleanly.
- [ ] Keep both services on **`localhost` / `127.0.0.1`** (`backend: 8080`, `frontend: 5173` or `vite preview`).
- [ ] Pre-test the TomTom API key in `.env` on demo morning **before** going on stage: confirm the topbar badge explicitly reads **`Live`** when online (or **`Simulated`** if offline mode is intentional).
- [ ] Keep a local screen recording of the 8-step walkthrough ready as zero-risk backup.


### 12. Explain a crowd-driven allocation

In AI decisions enable nowcast and choose Live A*. Jump to 08:00 in Controls. In Crowd lab add 300 passengers at a hub. Choose Greedy + queue backlog in Controls and click Re-allocate now. Open AI decisions to read the outcome, route counts, estimated wait change and allocation replay. A decision below the threshold can legitimately leave the fleet unchanged.

### 13. Inspect a move after a road closure

Use Roads to block a road between a pending bus move and its target route. Resume simulation so the bus reaches the reassignment point. In AI decisions select the newest matching move. If another entry is reachable, inspect its highlighted stop and A* search count. Cancellation requires every target entry to be unreachable; a single closure on a connected road network can produce a detour instead.

### 15. Crowd planner → Linked list → Fleet animated dispatch preview
- **Clicks**: On **Crowd planner**, choose start and destination, adjust stop queues, **Bus budget**, and **Drop-off assumption** (**Everyone rides to the destination** default, `80% get off (rounded)`, `1 person gets off`, or `2 people get off`). Expand **Show full list** or click any node in the **Route linked list** bar (traversed from C `linkedlist.c`) to highlight it, its arrow, and its next stop on the map. Click **Apply this plan to fleet** to switch to **Fleet optimization**, then use **Play**, **Pause**, and **Restart** on the animated preview map.
- **What the audience must see**: Route colours match the dynamic map key (`#095db3` solid recommended, `#ea580c` dashed original before closure, purple/teal/pink dashed other options, `#dc2626` solid blocked road). Both tabs display identical C-computed `required`, `served`, and `still_waiting` counts, and the animated preview bus stops at each stop's mapped coordinate while highlighting the matching table row.

Advance through several 15-minute slices with nowcasting enabled. In AI decisions compare the surge stop's multiplier with the 1.0 reference line, then inspect its alpha and beta in the table. The largest deviations can be above or below forecast.
