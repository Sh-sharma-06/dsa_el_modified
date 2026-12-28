#ifndef TRANSPORT_PLANNER_H
#define TRANSPORT_PLANNER_H

#include <stddef.h>
#include "common.h"

#ifdef __cplusplus
extern "C" {
#endif

#define PLANNER_CLOSURE_RADIUS_KM 0.025

typedef struct PlannerPoint {
    double lat;
    double lng;
} PlannerPoint;

typedef struct PlannerRouteInput {
    int index;
    double speed_kmh;
    int people;
    const PlannerPoint *path;
    size_t path_len;
} PlannerRouteInput;

typedef struct PlannerRankEntry {
    int index;
    int people;
    double minutes;
    double km;
    size_t nodes_explored;
} PlannerRankEntry;

typedef struct PlannerResult {
    int best_index; /* -1 when no route qualifies */
    PlannerRankEntry *ranked;
    size_t ranked_count;
} PlannerResult;

void planner_result_free(PlannerResult *res);

/**
 * Evaluates published service branches using the backend Graph, Heap, and A*
 * pathfinding implementation. Skips any road section within 25 m of a closure
 * marker and excludes routes with speed_kmh <= 0. Ranks reachable routes by:
 *   1. Most waiting passengers first.
 *   2. Shortest estimated driving time second.
 */
Status planner_rank_routes(const PlannerRouteInput *routes, size_t n_routes,
                           const PlannerPoint *closures, size_t n_closures,
                           PlannerResult *out);

#ifdef __cplusplus
}
#endif

#endif /* TRANSPORT_PLANNER_H */
