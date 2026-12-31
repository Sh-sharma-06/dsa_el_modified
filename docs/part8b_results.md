# T8B paired policy evaluation

> **Note:** All historical results and experiment configurations documented in this file were run with **60 seats per bus** (prior to the switch to the canonical **40-seat** capacity). The archived numbers are preserved unchanged.

The metric is mean passenger wait in seconds, including passengers still waiting at the end of the simulation. Each paired difference subtracts the reference policy's wait for the same scenario and seed. A negative difference favors the policy being evaluated. A win, tie or loss describes that seed-level comparison. An interval excluding zero is marked **significant**; an interval containing zero is **inconclusive**. Intervals are individual 95% intervals without a multiple-comparison adjustment.

## Experiment configuration

All runs use 60 stops, six routes, 36 buses, capacity 60, time-based initial spacing and DRAIN reassignment. The simulation runs on a weekday from 06:00 until 22:00, with 15-minute slices, a 30-minute warm-up, traffic enabled, 30-minute reallocation intervals and a hysteresis threshold of 0.02.

| Policy | Allocation | Demand predictor | Deadhead | Nowcast |
|---|---|---|---|---|
| fixed_equal | Equal | None | Matrix | Off |
| fixed_proportional | Proportional | Fixed weights from the MA weekday profile | Matrix | Off |
| greedy_marginal_ma | Greedy marginal | Moving average | Live A* | Off |
| greedy_marginal_ma_nowcast | Greedy marginal | Moving average | Live A* | On |
| greedy_queue_ma | Queue-aware greedy | Moving average | Live A* | Off |
| greedy_queue_ma_nowcast | Queue-aware greedy | Moving average | Live A* | On |

The explicit policy list below selects the experimental configurations. The original default evaluation retains the legacy matrix configuration for its marginal-MA row so its archived output remains reproducible.

Normal and surge use dry weather, zero reserve and anomaly handling off. Rain-event uses three reserves, anomaly detection and dispatch, rain starting at 08:00 and the hub event from 17:00 to 19:00. Surge triples arrivals at every stop on the route serving the highest-scale hub, breaking ties by lowest stop index and using stop 0 if no hub exists. Setting the multiplier after the 07:45 slice and restoring it after the 09:45 slice affects the eight slices starting at 08:00 through 09:45.

## Reproduce the full evaluation

Run these commands in WSL from the project root. The two runs use the same seeds, 1000 through 1029. Copy the six summary CSVs into `docs/raw/` and render the measured table from those copies.

```bash
make -C backend cli
policies=fixed_equal,fixed_proportional,greedy_marginal_ma,greedy_marginal_ma_nowcast,greedy_queue_ma,greedy_queue_ma_nowcast
backend/build/transport_cli eval-run --data-dir data --seeds 30 --scenarios normal,rain-event,surge --policies "$policies" --out-dir data/eval_t8b/vs_equal
backend/build/transport_cli eval-run --data-dir data --seeds 30 --scenarios normal,rain-event,surge --policies "$policies" --baseline greedy_marginal_ma --out-dir data/eval_t8b/vs_marginal
cp data/eval_t8b/vs_equal/summary_*.csv data/eval_t8b/vs_marginal/summary_*.csv docs/raw/
python3 scripts/t8b_report.py
```

## Measured outcomes

Pending the six 30-seed summary CSVs. The design includes 30 non-self comparisons across the two reference tables, plus six reference rows. The five-seed verification runs are excluded from this results table.
