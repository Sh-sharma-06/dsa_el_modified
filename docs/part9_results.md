# T9 crowd drill verification

The frozen repository tag is `final` (`b00b08e`). T9 uses the verified T8A simulation APIs at local checkpoint `b585c7f`. The diff from the tag includes both tasks. The diff from the checkpoint isolates T9.

## Fixture observations

| Fleet at stop 1 | Boarding clearance | Mean wait | Maximum wait | Full-bus visits |
|---:|---:|---:|---:|---:|
| 1 bus | 24.70 min | 664 s | 1480 s | 2 |
| 2 buses | 13.35 min | 392 s | 800 s | 2 |

The table uses 25 injected riders, 10 seats and 0.05-minute sampling. Exact final boarding times are 1480 and 800 seconds. The 15-minute target selects two buses. The 25-minute target selects one. Neither fleet meets the 10-minute target.

With two five-person crowds and five seats, one-leg rides gave a 60-second mean wait and alightings at stops 1 and 2. Three-leg rides gave a 400-second mean wait and alightings at stops 3 and 0. The line-graph block preview found no detour for the 100-second first leg. The grid test found a detour. Both previews restored the original block flag before the scheduled change.

## Real-data curl observations

The server used the checked-in graph cache, offline traffic, seed 42 and the oracle fallback available in this checkout. The first hub was stop **10, Khodays Circle**, on R2. A stop-scope drill with 300 riders took **0.037308 s**. The default target was 30 minutes, testing fleets of one through eight. Both short and long rides returned a null recommendation. At eight buses both queues cleared in 36.8 minutes. Delivery took 48.1 minutes for short rides and 88.2 minutes for long rides. [Response](mock/t9_drill.json) and [curl timings](raw/t9_drill_time.txt).

A concurrent route-scope drill injected 5000 riders at each of 10 stops (50,000 total), enabled background demand and tested four patterns, 12 fleet sizes and a 360-minute horizon. Curl measured **0.946876 s**. The unchanged stress script sent 1500 other requests across eight workers against the same running server and reported zero 5xx or transport errors. Its 400 and 409 counts are included in the [raw stress output](raw/t9_stress.txt).

## Checks

- All 30 suites passed, 222 tests total. The 27 frozen test/assertion summaries match the checked-in transcript. T8A remains at 6 tests and 536 assertions. The drill suite adds 4 tests and 84 assertions, and the crowd API suite adds 6 tests and 78 assertions. [Normal build and tests](raw/t9_test.txt)
- All suites passed with address and undefined-behavior sanitizers. Every suite binary reported zero Valgrind errors and zero bytes in use at exit. [ASan and UBSan](raw/t9_asan.txt) and [Valgrind](raw/t9_valgrind.txt)
- The unchanged smoke script passed. The unchanged TSan target passed its suite, smoke and stress phases. The local evaluation endpoint used the frozen evaluation summary supplied in the repository. [Smoke](raw/t9_smoke.txt) and [TSan](raw/t9_tsan.txt)
- The separate server Valgrind script passed 200 mixed requests with zero errors and zero bytes in use at exit. Its initial debug build exceeded the script's startup timeout. The successful run used the same sources compiled with GCC `-O2 -g` and the script's `SERVER_BIN` override. [Server Valgrind](raw/t9_api_valgrind.txt)

## Tag comparison

`git diff --stat final`

```text
 backend/Makefile               |    7 +-
 backend/README.md              |   26 +
 backend/include/api_json.h     |   15 +
 backend/include/drill.h        |   41 +
 backend/include/sim.h          |   35 +
 backend/src/api_http.c         |   74 +-
 backend/src/api_json.c         |  496 ++++++++++++
 backend/src/drill.c            |  124 +++
 backend/src/sim.c              |  174 ++++-
 backend/tests/test_api_crowd.c |  269 +++++++
 backend/tests/test_drill.c     |  150 ++++
 backend/tests/test_sim_crowd.c |  275 +++++++
 backend/tools/transport_cli.c  |   96 +++
 docs/api_contract.md           |   35 +
 docs/mock/t9_block_clear.json  |    1 +
 docs/mock/t9_block_create.json |    1 +
 docs/mock/t9_blocks.json       |    1 +
 docs/mock/t9_crowd.json        |    1 +
 docs/mock/t9_drill.json        |    1 +
 docs/mock/t9_flow.json         |    1 +
 docs/mock/t9_multiplier.json   |    1 +
 docs/mock/t9_near.json         |    1 +
 docs/mock/t9_od.json           |    1 +
 docs/mock/t9_ride.json         |    1 +
 docs/mock/t9_series.json       |    1 +
 docs/mock/t9_stops.json        |    1 +
 docs/part8a_results.txt        |   86 +++
 docs/part9_results.md          |   71 ++
 docs/raw/t9_api_valgrind.txt   |   15 +
 docs/raw/t9_asan.txt           |  645 ++++++++++++++++
 docs/raw/t9_drill_time.txt     |    5 +
 docs/raw/t9_smoke.txt          |   30 +
 docs/raw/t9_stress.txt         |    7 +
 docs/raw/t9_test.txt           |  642 ++++++++++++++++
 docs/raw/t9_tsan.txt           |  718 ++++++++++++++++++
 docs/raw/t9_valgrind.txt       | 1634 ++++++++++++++++++++++++++++++++++++++++
 36 files changed, 5660 insertions(+), 22 deletions(-)
```
