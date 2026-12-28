# T8B Stage 3 verification

## Handover verification update

The corrected 10b regression independently enumerates the five legal fleet splits using the exact 09:00 demands. With the queue empty and the fleet at [2,4], the decision targets [5,1] and requests three moves. All 14 simulation-reason tests passed (1,238 assertions). Both comparison modes match t9 byte for byte with zero skipped cases. 33 suites; 247 tests; 158686 assertions; Valgrind: 33 clean summaries; ASan/UBSan: 33 suites, 0 failed tests. [Reason suite output](raw/t8b_test10b.txt) | [Full tests](raw/t8b_final-test.txt) | [Valgrind](raw/t8b_final-val.txt) | [ASan](raw/t8b_final-asan.txt)

The original Stage 3 verification below predates test 10b and the Stage 4 API suite.


The working tree is on `t8b`. The Stage 3 comparison point is `fe5abee`. The CLI prints the new table when `sim-run` receives an explicit `--deadhead` option, including `--deadhead matrix`. Omitting it preserves the existing output format.

## Cumulative tracked changes against t10

```text
 backend/Makefile                 |    4 +-
 backend/include/nowcast.h        |   67 +++
 backend/include/sim.h            |   78 ++-
 backend/src/nowcast.c            |   98 ++++
 backend/src/sim.c                |  455 +++++++++++++--
 backend/tests/test_nowcast.c     |  383 +++++++++++++
 backend/tests/test_sim_reasons.c | 1130 ++++++++++++++++++++++++++++++++++++++
 backend/tools/transport_cli.c    |   51 ++
 8 files changed, 2208 insertions(+), 58 deletions(-)
```

| Path | Role |
|---|---|
| backend/Makefile | Registers the nowcast and simulation-reason suites. |
| backend/include/nowcast.h | Earlier public nowcast API. |
| backend/include/sim.h | Earlier queue, nowcast and decision APIs plus Stage 3 deadhead modes and move records. |
| backend/src/nowcast.c | Earlier nowcast implementation. |
| backend/src/sim.c | Earlier demand and decision changes plus live routing, cancellation, dispatch and the move-history ring. |
| backend/tests/test_nowcast.c | Earlier nowcast unit tests. |
| backend/tests/test_sim_reasons.c | Earlier decision tests plus eight Stage 3 move tests. |
| backend/tools/transport_cli.c | Earlier policy options plus deadhead selection and the move table. |

This verification report is a new, untracked file and is excluded from the Git stat above.

## Lines replaced in sim.c during Stage 3

Keep the legacy matrix recomputation for DRAIN and manual moves only in matrix mode. Live mode has already selected its entry before unloading.

```diff
@@ -463 +529,2 @@ static void process_arrive(Sim *s, SimEvent *ev) {
-                if (s->cfg.reassign_mode == SIM_REASSIGN_DRAIN || b->pending_recompute) {
```

Split the empty-reserve check from candidate selection so live searches and the legacy matrix selector can share the dispatch code.

```diff
@@ -882,3 +958 @@ static void emergency_dispatch(Sim *s, size_t flagged_stop) {
-    Status st = fleet_pick_nearest(s->net, cands, n_cands, target_route,
-                                   &cand_idx, &deadhead_s, &entry_stop);
-    if (st == STATUS_ERR_EMPTY || n_cands == 0) {
```

Name the legacy default using the public matrix constant.

```diff
@@ -1139 +1264 @@ void sim_config_default(SimConfig *c) {
-    c->deadhead_mode = 0;
```

Validate the same two allowed values using their public constants.

```diff
@@ -1201 +1326 @@ Status sim_create(NetworkModel *net, const SimConfig *cfg, Sim **out) {
-    if (c.deadhead_mode != 0 && c.deadhead_mode != 1) {
```

Require a stop matrix for manual moves only when the active mode uses it.

```diff
@@ -1833 +1958,2 @@ Status sim_request_move(Sim *s, int bus_id, int to_route) {
-    if (to_route >= 0 && s->n_stops >= 2 && network_stop_time_s(s->net, 0, 1) < 0.0) {
```

## Default regression guards

The reference CLI was built from a WSL archive of tag `t9` using the project training data. Both unified diffs emitted no lines. Raw exit codes and skip counts follow.

```text
dump-diff=0
/tmp/before_t8b.txt:0
/home/shreyyyoo/transport_verify/t8b-stage3.2Yu12MIo/dump.txt:0
drain-diff=0
/tmp/before_t8b_drain.txt:0
/home/shreyyyoo/transport_verify/t8b-stage3.2Yu12MIo/drain.txt:0
```

## Final Stage 3 test results

The initial controller test observed four moves by minute 520. Its 30-minute schedule permitted a second decision at minute 510. The corrected fixture uses a 60-minute reallocation interval for both policies, so the next scheduled decision is at 540. The forced decision, observation time, expected move counts, production scheduling and assertion tolerances are unchanged.

| Revision | Suites | Tests | Assertions | Failures |
|---|---:|---:|---:|---:|
| Stage 2 | 32 | 235 | 157,594 | 0 |
| Stage 3 | 32 | 243 | 158,607 | 0 |

Only the simulation-reason suite changed. All 13 tests and 1,217 assertions in that suite passed. All 32 suites also passed under ASan/UBSan and Valgrind. The final build reconfirmed the byte comparisons above.

### WSL make test suite summaries

```text
Running build/tests/test_linkedlist ...
Tests run: 8 | Passed: 8 | Failed: 0
Assertions run: 89 | Failed: 0
Running build/tests/test_stack ...
Tests run: 5 | Passed: 5 | Failed: 0
Assertions run: 3052 | Failed: 0
Running build/tests/test_queue ...
Tests run: 6 | Passed: 6 | Failed: 0
Assertions run: 134 | Failed: 0
Running build/tests/test_tree ...
Tests run: 4 | Passed: 4 | Failed: 0
Assertions run: 57 | Failed: 0
Running build/tests/test_heap ...
Tests run: 7 | Passed: 7 | Failed: 0
Assertions run: 6127 | Failed: 0
Running build/tests/test_avl ...
Tests run: 8 | Passed: 8 | Failed: 0
Assertions run: 4563 | Failed: 0
Running build/tests/test_hashtable ...
Tests run: 6 | Passed: 6 | Failed: 0
Assertions run: 65090 | Failed: 0
Running build/tests/test_types ...
Tests run: 7 | Passed: 7 | Failed: 0
Assertions run: 78 | Failed: 0
Running build/tests/test_graph ...
Tests run: 7 | Passed: 7 | Failed: 0
Assertions run: 142 | Failed: 0
Running build/tests/test_pathfind ...
Tests run: 4 | Passed: 4 | Failed: 0
Assertions run: 9229 | Failed: 0
Running build/tests/test_reroute ...
Tests run: 11 | Passed: 11 | Failed: 0
Assertions run: 122 | Failed: 0
Running build/tests/test_traffic_sim ...
Tests run: 7 | Passed: 7 | Failed: 0
Assertions run: 147 | Failed: 0
Running build/tests/test_traffic_client ...
Tests run: 11 | Passed: 11 | Failed: 0
Assertions run: 74 | Failed: 0
Running build/tests/test_osm_loader ...
Tests run: 4 | Passed: 4 | Failed: 0
Assertions run: 60 | Failed: 0
Running build/tests/test_graph_scc ...
Tests run: 9 | Passed: 9 | Failed: 0
Assertions run: 36670 | Failed: 0
Running build/tests/test_demand_model ...
Tests run: 12 | Passed: 12 | Failed: 0
Assertions run: 23905 | Failed: 0
Running build/tests/test_ai_inference ...
Tests run: 3 | Passed: 3 | Failed: 0
Assertions run: 2515 | Failed: 0
Running build/tests/test_ai_demand ...
Tests run: 7 | Passed: 7 | Failed: 0
Assertions run: 213 | Failed: 0
Running build/tests/test_network ...
Tests run: 7 | Passed: 7 | Failed: 0
Assertions run: 570 | Failed: 0
Running build/tests/test_fleet_alloc ...
Tests run: 9 | Passed: 9 | Failed: 0
Assertions run: 1898 | Failed: 0
Running build/tests/test_anomaly ...
Tests run: 7 | Passed: 7 | Failed: 0
Assertions run: 45 | Failed: 0
Running build/tests/test_sim ...
Tests run: 23 | Passed: 23 | Failed: 0
Assertions run: 292 | Failed: 0
Running build/tests/test_sim_ext ...
Tests run: 10 | Passed: 10 | Failed: 0
Assertions run: 252 | Failed: 0
Running build/tests/test_eval ...
Tests run: 5 | Passed: 5 | Failed: 0
Assertions run: 126 | Failed: 0
Running build/tests/test_registry ...
Tests run: 8 | Passed: 8 | Failed: 0
Assertions run: 278 | Failed: 0
Running build/tests/test_api_json ...
Tests run: 6 | Passed: 6 | Failed: 0
Assertions run: 245 | Failed: 0
Running build/tests/test_api_actions ...
Tests run: 5 | Passed: 5 | Failed: 0
Assertions run: 111 | Failed: 0
Running build/tests/test_sim_crowd ...
Tests run: 6 | Passed: 6 | Failed: 0
Assertions run: 536 | Failed: 0
Running build/tests/test_drill ...
Tests run: 4 | Passed: 4 | Failed: 0
Assertions run: 84 | Failed: 0
Running build/tests/test_api_crowd ...
Tests run: 6 | Passed: 6 | Failed: 0
Assertions run: 78 | Failed: 0
Running build/tests/test_nowcast ...
Tests run: 8 | Passed: 8 | Failed: 0
Assertions run: 608 | Failed: 0
Running build/tests/test_sim_reasons ...
Tests run: 13 | Passed: 13 | Failed: 0
Assertions run: 1217 | Failed: 0
```

### Valgrind and ASan/UBSan

```text
32  ERROR SUMMARY: 0 errors from 0 contexts
32  All heap blocks were freed -- no leaks are possible
==1191==     in use at exit: 0 bytes in 0 blocks
==1191==   total heap usage: 46,177 allocs, 46,177 frees, 18,879,400 bytes allocated
==1191== 
==1191== All heap blocks were freed -- no leaks are possible
==1191== 
==1191== For lists of detected and suppressed errors, rerun with: -s
==1191== ERROR SUMMARY: 0 errors from 0 contexts (suppressed: 0 from 0)
========================================
ALL TEST SUITES PASSED UNDER VALGRIND
========================================

ASan/UBSan (make asan, exit 0)
Tests run: 13 | Passed: 13 | Failed: 0
Assertions run: 1217 | Failed: 0
----------------------------------------
========================================
ALL TEST SUITES PASSED SUCCESSFULLY
========================================
make[1]: Leaving directory '/home/shreyyyoo/transport_verify/t8b-stage3.2Yu12MIo/stage3/backend'
```
