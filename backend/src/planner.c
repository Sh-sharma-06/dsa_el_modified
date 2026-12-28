#include "planner.h"
#include "graph.h"
#include "heap.h"
#include "pathfind.h"

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static void planner_xy(PlannerPoint p, double *x, double *y) {
    *x = p.lat * 111.2;
    *y = p.lng * 108.35;
}

static double planner_dist_km(PlannerPoint a, PlannerPoint b) {
    double ax = 0.0, ay = 0.0, bx = 0.0, by = 0.0;
    planner_xy(a, &ax, &ay);
    planner_xy(b, &bx, &by);
    return hypot(ax - bx, ay - by);
}

static double planner_road_dist_km(PlannerPoint p, PlannerPoint a, PlannerPoint b) {
    double x = 0.0, y = 0.0, ax = 0.0, ay = 0.0, bx = 0.0, by = 0.0;
    planner_xy(p, &x, &y);
    planner_xy(a, &ax, &ay);
    planner_xy(b, &bx, &by);
    double dx = bx - ax;
    double dy = by - ay;
    double denom = dx * dx + dy * dy;
    double t = (denom > 0.0) ? ((x - ax) * dx + (y - ay) * dy) / denom : 0.0;
    if (t < 0.0) t = 0.0;
    if (t > 1.0) t = 1.0;
    return hypot(x - ax - t * dx, y - ay - t * dy);
}

static int segment_is_blocked(PlannerPoint a, PlannerPoint b,
                              const PlannerPoint *closures, size_t n_closures) {
    for (size_t i = 0; i < n_closures; i++) {
        if (planner_road_dist_km(closures[i], a, b) <= PLANNER_CLOSURE_RADIUS_KM) {
            return 1;
        }
    }
    return 0;
}

static int64_t point_osm_key(PlannerPoint p) {
    int64_t lat_i = (int64_t)llround(p.lat * 1000000.0);
    int64_t lng_i = (int64_t)llround(p.lng * 1000000.0);
    return (lat_i * 1000000000LL) ^ lng_i;
}

static int rank_entry_cmp(const void *va, const void *vb) {
    const PlannerRankEntry *a = (const PlannerRankEntry *)va;
    const PlannerRankEntry *b = (const PlannerRankEntry *)vb;
    if (a->people != b->people) {
        return (a->people > b->people) ? -1 : 1;
    }
    if (fabs(a->minutes - b->minutes) > 1e-9) {
        return (a->minutes < b->minutes) ? -1 : 1;
    }
    if (a->index != b->index) {
        return (a->index < b->index) ? -1 : 1;
    }
    return 0;
}

void planner_result_free(PlannerResult *res) {
    if (!res) return;
    free(res->ranked);
    res->ranked = NULL;
    res->ranked_count = 0U;
    res->best_index = -1;
}

Status planner_rank_routes(const PlannerRouteInput *routes, size_t n_routes,
                           const PlannerPoint *closures, size_t n_closures,
                           PlannerResult *out) {
    if (!out) return STATUS_ERR_NULL;
    out->best_index = -1;
    out->ranked = NULL;
    out->ranked_count = 0U;

    if (n_routes == 0U) return STATUS_OK;
    if (!routes) return STATUS_ERR_NULL;

    Heap *heap = heap_create(rank_entry_cmp, free, NULL);
    if (!heap) return STATUS_ERR_NOMEM;

    for (size_t r = 0; r < n_routes; r++) {
        const PlannerRouteInput *rt = &routes[r];
        if (rt->speed_kmh <= 0.0 || !isfinite(rt->speed_kmh) || !rt->path || rt->path_len < 2U) {
            continue;
        }

        Graph *g = graph_create();
        if (!g) {
            heap_destroy(heap);
            return STATUS_ERR_NOMEM;
        }

        int start_node = -1;
        int goal_node = -1;
        int failed = 0;
        double total_km = 0.0;

        for (size_t i = 0; i < rt->path_len; i++) {
            int nid = graph_add_node(g, point_osm_key(rt->path[i]),
                                     rt->path[i].lat, rt->path[i].lng, NULL, 1);
            if (nid < 0) {
                failed = 1;
                break;
            }
            if (i == 0U) start_node = nid;
            if (i == rt->path_len - 1U) goal_node = nid;

            if (i > 0U) {
                double d_km = planner_dist_km(rt->path[i - 1U], rt->path[i]);
                total_km += d_km;
                int prev_nid = graph_add_node(g, point_osm_key(rt->path[i - 1U]),
                                              rt->path[i - 1U].lat, rt->path[i - 1U].lng, NULL, 1);
                if (prev_nid < 0 || prev_nid == nid || d_km <= 1e-9) {
                    continue;
                }
                double length_m = d_km * 1000.0;
                double base_time_s = (d_km / rt->speed_kmh) * 3600.0;
                int eid = graph_add_edge(g, prev_nid, nid, length_m, base_time_s, NULL, ROAD_PRIMARY);
                if (eid < 0) {
                    failed = 1;
                    break;
                }
                if (closures && n_closures > 0U &&
                    segment_is_blocked(rt->path[i - 1U], rt->path[i], closures, n_closures)) {
                    graph_set_blocked(g, eid, 1);
                }
            }
        }

        if (!failed && start_node >= 0 && goal_node >= 0) {
            PathResult pr;
            path_result_init(&pr);
            Status st = find_path(g, start_node, goal_node, SEARCH_ASTAR, COST_STATIC, &pr);
            if (st == STATUS_OK && pr.found) {
                PlannerRankEntry *entry = (PlannerRankEntry *)malloc(sizeof(PlannerRankEntry));
                if (!entry) {
                    path_result_free(&pr);
                    graph_destroy(g);
                    heap_destroy(heap);
                    return STATUS_ERR_NOMEM;
                }
                entry->index = rt->index;
                entry->people = rt->people;
                entry->minutes = pr.total_time_s / 60.0;
                entry->km = total_km;
                entry->nodes_explored = pr.nodes_explored;
                if (heap_push(heap, entry) != STATUS_OK) {
                    free(entry);
                    path_result_free(&pr);
                    graph_destroy(g);
                    heap_destroy(heap);
                    return STATUS_ERR_NOMEM;
                }
            }
            path_result_free(&pr);
        }

        graph_destroy(g);
    }

    size_t count = heap_size(heap);
    if (count > 0U) {
        out->ranked = (PlannerRankEntry *)malloc(count * sizeof(PlannerRankEntry));
        if (!out->ranked) {
            heap_destroy(heap);
            return STATUS_ERR_NOMEM;
        }
        for (size_t i = 0; i < count; i++) {
            PlannerRankEntry *item = (PlannerRankEntry *)heap_pop(heap);
            out->ranked[i] = *item;
            free(item);
        }
        out->ranked_count = count;
        out->best_index = out->ranked[0].index;
    }

    heap_destroy(heap);
    return STATUS_OK;
}
