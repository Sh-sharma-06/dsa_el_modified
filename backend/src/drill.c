#include "drill.h"
#include <limits.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

void drill_config_default(DrillConfig *c) {
    if (c) *c = (DrillConfig){.seed=42, .start_min=480, .horizon_min=240,
        .step_min=0.1, .capacity=DEFAULT_BUS_CAPACITY, .dwell_s=20, .per_pax_s=1,
        .ride_pattern=SIM_RIDE_UNIFORM, .ride_fixed=1, .day_type=DAY_WEEKDAY};
}

Status drill_run(NetworkModel *net, const DrillConfig *cfg, const DrillInject *inj,
                 size_t n_inj, int buses_on_route, DrillResult *out, size_t *alight_by_stop) {
    if (!net || !cfg || !inj || !out) return STATUS_ERR_NULL;
    size_t nr = network_route_count(net), ns = network_stop_count(net);
    if (!n_inj || buses_on_route < 1 || buses_on_route > 20 ||
        nr > INT_MAX-20 || cfg->target_route < 0 || (size_t)cfg->target_route >= nr ||
        !(cfg->start_min >= 0 && cfg->start_min <= 1425) || fmod(cfg->start_min,15) != 0 ||
        !(cfg->horizon_min >= 15 && cfg->start_min + cfg->horizon_min <= 1440) ||
        !(cfg->step_min > 0 && isfinite(cfg->step_min)) ||
        cfg->start_min + cfg->step_min == cfg->start_min ||
        !isfinite(cfg->per_pax_s) || !isfinite(cfg->dwell_s) || !isfinite(cfg->travel_noise))
        return STATUS_ERR_INVALID;
    size_t total = 0;
    for (size_t i = 0; i < n_inj; i++) {
        if (inj[i].stop >= ns || inj[i].count < 1 || inj[i].count > 5000 ||
            total > SIZE_MAX - (size_t)inj[i].count) return STATUS_ERR_INVALID;
        total += (size_t)inj[i].count;
    }
    SimConfig sc;
    sim_config_default(&sc);
    sc.seed = cfg->seed;
    sc.start_min = cfg->start_min;
    sc.end_min = sc.start_min + 15 * ceil(cfg->horizon_min / 15);
    sc.warmup_min = 0;
    sc.slice_min = 15;
    sc.apply_traffic = 0;
    sc.arrivals_enabled = cfg->background_arrivals;
    sc.rain = cfg->rain;
    sc.day_type = cfg->day_type;
    sc.bus_capacity = cfg->capacity;
    sc.per_pax_s = cfg->per_pax_s;
    sc.dwell_s = cfg->dwell_s;
    sc.travel_noise = cfg->travel_noise;
    sc.ride_fixed = cfg->ride_fixed;
    sc.ride_pattern = cfg->ride_pattern;
    sc.initial_spacing = SIM_SPACING_BY_TIME;
    sc.reassign_mode = SIM_REASSIGN_DRAIN;
    sc.n_buses = (int)nr - 1 + buses_on_route;
    sc.n_reserve = 0;
    sc.policy = SIM_POLICY_FIXED_PROPORTIONAL;
    sc.anomaly_detect = sc.anomaly_dispatch = 0;
    double *weights = calloc(nr, sizeof(*weights));
    unsigned char *source = calloc(ns, sizeof(*source));
    if (!weights || !source) { free(weights); free(source); return STATUS_ERR_NOMEM; }
    weights[cfg->target_route] = 1;
    sc.prop_weights = weights;
    Sim *s = NULL;
    Status st = sim_create(net, &sc, &s);
    free(weights);
    for (size_t i = 0; st == STATUS_OK && i < n_inj; i++) {
        source[inj[i].stop] = 1;
        st = sim_inject_arrivals(s, inj[i].stop, sc.start_min * 60, inj[i].count, 0);
    }
    DrillResult r;
    memset(&r, 0, sizeof(r));
    r.buses = buses_on_route;
    r.board_clear_min = r.delivered_min = -1;
    /* Query the O(1) flow counters. sim_stats traverses queues, so read it only once. */
    for (size_t step = 0; st == STATUS_OK; step++) {
        double elapsed = fmin((double)step * cfg->step_min, cfg->horizon_min);
        st = sim_run_until(s, sc.start_min + elapsed);
        if (st != STATUS_OK) break;
        size_t waiting = 0;
        r.boarded = r.alighted = 0;
        for (size_t i = 0; i < ns; i++) {
            SimStopFlow flow;
            st = sim_stop_flow(s, i, &flow);
            if (st != STATUS_OK) break;
            if (source[i]) waiting += flow.waiting;
            r.boarded += flow.boarded;
            r.alighted += flow.alighted;
            if (alight_by_stop) alight_by_stop[i] = flow.alighted;
        }
        if (!waiting && r.boarded >= total && r.board_clear_min < 0) r.board_clear_min = elapsed;
        if (r.alighted >= total && r.delivered_min < 0) r.delivered_min = elapsed;
        r.cleared = r.board_clear_min >= 0 && r.delivered_min >= 0;
        if (r.cleared || elapsed >= cfg->horizon_min) break;
    }
    if (st == STATUS_OK) {
        SimStats stats;
        st = sim_stats(s, &stats);
        if (st == STATUS_OK) {
            r.mean_wait_s = stats.mean_wait_boarded_s;
            r.max_wait_s = stats.wait_max_s;
            r.full_bus_events = stats.full_bus_events;
            r.still_waiting = stats.still_waiting;
            memcpy(out, &r, sizeof(r));
        }
    }
    sim_destroy(s);
    free(source);
    return st;
}

Status drill_sweep(NetworkModel *net, const DrillConfig *cfg, const DrillInject *inj,
                   size_t n_inj, int k_min, int k_max, DrillResult *out) {
    if (!out) return STATUS_ERR_NULL;
    if (k_min < 1 || k_min > k_max || k_max > 20) return STATUS_ERR_INVALID;
    for (int k = k_min; k <= k_max; k++) {
        Status st = drill_run(net, cfg, inj, n_inj, k, &out[k-k_min], NULL);
        if (st != STATUS_OK) return st;
    }
    return STATUS_OK;
}

int drill_recommend(const DrillResult *r, size_t n, double target_clear_min) {
    int best = -1;
    for (size_t i = 0; r && i < n; i++)
        if (r[i].cleared && r[i].board_clear_min <= target_clear_min &&
            (best < 0 || r[i].buses < best)) best = r[i].buses;
    return best;
}
