#ifndef TRANSPORT_DRILL_H
#define TRANSPORT_DRILL_H
#include "sim.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct DrillInject { size_t stop; int count; } DrillInject;
typedef struct DrillConfig {
    uint64_t seed;
    double start_min, horizon_min, step_min;
    int capacity;
    double dwell_s, per_pax_s, travel_noise;
    int ride_pattern, ride_fixed, target_route, background_arrivals;
    DayType day_type;
    int rain;
} DrillConfig;
typedef struct DrillResult {
    int buses, cleared;
    double board_clear_min, delivered_min;
    size_t boarded, alighted;
    double mean_wait_s, max_wait_s;
    size_t full_bus_events, still_waiting;
} DrillResult;

void drill_config_default(DrillConfig *c);
/* Synchronous; caller serializes access to net. Neither the graph nor route
 * history is changed. Optional alight_by_stop has network_stop_count(net)
 * entries. Threshold times are elapsed minutes, or -1 when unreached. */
Status drill_run(NetworkModel *net, const DrillConfig *cfg, const DrillInject *inj,
                 size_t n_inj, int buses_on_route, DrillResult *out, size_t *alight_by_stop);
/* out has k_max - k_min + 1 entries, in increasing fleet size order. */
Status drill_sweep(NetworkModel *net, const DrillConfig *cfg, const DrillInject *inj,
                   size_t n_inj, int k_min, int k_max, DrillResult *out);
int drill_recommend(const DrillResult *r, size_t n, double target_clear_min);

#ifdef __cplusplus
}
#endif
#endif
