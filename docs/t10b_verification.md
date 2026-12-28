# T10B frontend verification

WSL real-server and mock contracts passed, including a forced queue decision and configuration update. The frontend suite grew from 121 to 167 passing tests. Lint and production build passed. Vite reported a bundle size warning. The real move response supplies cancelled and omits executed. In the move history a false cancellation flag identifies an executed move. The archived decision's greedy-queue replay produced [6,7,5,6,4,5], matching its targets; the warning is absent for that fixture. A dedicated disagreement test verifies the warning.

The browser exercise used Chrome and a paused seed-42 WSL server. It covered live crowd injection, queue allocation, settings changes, the chart, and selecting a successful A* move. The cancellation path was checked by the simulation test and a frontend component test. The browser exercise did not produce a cancellation on the city network.

## File changes

- docs/DEMO.md: Walkthrough steps 12-14 for allocation, closures and estimates.
- docs/frontend_notes.md: Operator checklist, endpoint mapping and capacity handling.
- docs/raw/t10b_browser.txt: Raw browser output.
- docs/raw/t10b_build.txt: Raw build output.
- docs/raw/t10b_capacity_check.txt: Raw capacity check output.
- docs/raw/t10b_contract_before.txt: Raw contract before output.
- docs/raw/t10b_contract_mock.txt: Raw contract mock output.
- docs/raw/t10b_contract_real.txt: Raw contract real output.
- docs/raw/t10b_contract_windows_node_attempt.txt: Raw contract windows node attempt output.
- docs/raw/t10b_lint.txt: Raw lint output.
- docs/raw/t10b_npm_ci.txt: Raw npm ci output.
- docs/raw/t10b_test.txt: Raw test output.
- frontend/mock/server.mjs: Fixture responses, simulation settings and mock queue policy.
- frontend/scripts/contract_check.mjs: Shared response validation and live config/forced decision checks.
- frontend/src/App.tsx: AI decisions navigation and panel mount.
- frontend/src/api/decisionClient.ts: Typed fetch/update functions for the AI tab.
- frontend/src/api/decisionContract.d.mts: Type declarations for the shared validator.
- frontend/src/api/decisionContract.mjs: Validates decision, moves, nowcast and settings response shapes.
- frontend/src/api/decisionTypes.ts: Frontend data types from the real responses.
- frontend/src/api/types.ts: Config capacity/settings and queue allocation request type.
- frontend/src/api/validators.ts: Registers the decision contract with dev-mode validation.
- frontend/src/components/AiDecisions.test.tsx: 46 new replay, contract, panel and operation tests.
- frontend/src/components/AiDecisions.tsx: Decision card, interactive move history and nowcast controls.
- frontend/src/components/BusLayer.tsx: Live load and capacity-aware map markers and popups.
- frontend/src/components/ControlPanel.tsx: Queue policy, backlog help and force decision action.
- frontend/src/components/CrowdLab.tsx: Direct crowd injection at the selected live stop.
- frontend/src/components/DashboardPanel.tsx: Near-full count using reported fleet or individual capacity.
- frontend/src/components/aiDecisions.css: Scrollable tables, selection styling and responsive panel layout.
- frontend/src/lib/capacity.ts: Shared capacity resolution for map and dashboard.
- frontend/src/lib/decision.ts: Greedy replay, labels, movement explanations and deviations.
- frontend/src/state/AppState.tsx: Adds the AI tab and obtains current fleet capacity.
- scripts/frontend_contract.sh: Identifies the expanded contract checks at startup.

## Git diff stat before adding this report

```text
 docs/DEMO.md                                    |  12 +
 docs/frontend_notes.md                          |  22 ++
 docs/raw/t10b_browser.txt                       |   6 +
 docs/raw/t10b_build.txt                         |  19 ++
 docs/raw/t10b_capacity_check.txt                |   2 +
 docs/raw/t10b_contract_before.txt               |  34 +++
 docs/raw/t10b_contract_mock.txt                 |  40 +++
 docs/raw/t10b_contract_real.txt                 |  41 +++
 docs/raw/t10b_contract_windows_node_attempt.txt |  16 +
 docs/raw/t10b_lint.txt                          |   4 +
 docs/raw/t10b_npm_ci.txt                        |  13 +
 docs/raw/t10b_test.txt                          |  13 +
 frontend/mock/server.mjs                        |  19 +-
 frontend/scripts/contract_check.mjs             |  10 +-
 frontend/src/App.tsx                            |   3 +
 frontend/src/api/decisionClient.ts              |  10 +
 frontend/src/api/decisionContract.d.mts         |   6 +
 frontend/src/api/decisionContract.mjs           |  68 +++++
 frontend/src/api/decisionTypes.ts               |  49 +++
 frontend/src/api/types.ts                       |   5 +-
 frontend/src/api/validators.ts                  |   3 +-
 frontend/src/components/AiDecisions.test.tsx    | 348 +++++++++++++++++++++
 frontend/src/components/AiDecisions.tsx         | 386 ++++++++++++++++++++++++
 frontend/src/components/BusLayer.tsx            |  28 +-
 frontend/src/components/ControlPanel.tsx        |   6 +-
 frontend/src/components/CrowdLab.tsx            |  29 +-
 frontend/src/components/DashboardPanel.tsx      |   9 +-
 frontend/src/components/aiDecisions.css         |  41 +++
 frontend/src/lib/capacity.ts                    |   1 +
 frontend/src/lib/decision.ts                    |  87 ++++++
 frontend/src/state/AppState.tsx                 |  11 +-
 scripts/frontend_contract.sh                    |   1 +
 32 files changed, 1315 insertions(+), 27 deletions(-)
```
