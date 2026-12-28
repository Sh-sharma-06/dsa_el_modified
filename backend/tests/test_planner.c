#include <assert.h>
#include <stdio.h>
#include "planner.h"

static void test_ranking_and_tiebreak(void) {
    PlannerPoint fast_path[] = { {12.97, 77.57}, {12.98, 77.58}, {12.99, 77.59} };
    PlannerPoint long_path[] = { {12.97, 77.57}, {12.972, 77.585}, {12.985, 77.592}, {12.99, 77.59} };

    PlannerRouteInput routes[2];
    routes[0].index = 0;
    routes[0].speed_kmh = 30.0;
    routes[0].people = 20;
    routes[0].path = fast_path;
    routes[0].path_len = 3;

    routes[1].index = 1;
    routes[1].speed_kmh = 30.0;
    routes[1].people = 60;
    routes[1].path = long_path;
    routes[1].path_len = 4;

    PlannerResult res;
    assert(planner_rank_routes(routes, 2, NULL, 0, &res) == STATUS_OK);
    assert(res.ranked_count == 2);
    assert(res.best_index == 1);
    assert(res.ranked[0].people == 60);
    assert(res.ranked[1].index == 0);
    planner_result_free(&res);

    /* Equal people breaks ties by shortest estimated time. */
    routes[1].people = 20;
    assert(planner_rank_routes(routes, 2, NULL, 0, &res) == STATUS_OK);
    assert(res.ranked_count == 2);
    assert(res.best_index == 0);
    assert(res.ranked[0].minutes < res.ranked[1].minutes);
    planner_result_free(&res);
}

static void test_closures_and_zero_speed(void) {
    PlannerPoint p0[] = { {12.97, 77.57}, {12.98, 77.58}, {12.99, 77.59} };
    PlannerPoint p1[] = { {12.97, 77.57}, {12.975, 77.59}, {12.99, 77.59} };

    PlannerRouteInput routes[2];
    routes[0].index = 0;
    routes[0].speed_kmh = 24.0;
    routes[0].people = 50;
    routes[0].path = p0;
    routes[0].path_len = 3;

    routes[1].index = 1;
    routes[1].speed_kmh = 24.0;
    routes[1].people = 30;
    routes[1].path = p1;
    routes[1].path_len = 3;

    /* Closure directly on route 0 excludes it and selects route 1. */
    PlannerPoint closures[] = { {12.98, 77.58} };
    PlannerResult res;
    assert(planner_rank_routes(routes, 2, closures, 1, &res) == STATUS_OK);
    assert(res.ranked_count == 1);
    assert(res.best_index == 1);
    planner_result_free(&res);

    /* Route with speed_kmh = 0 (closed road reported by TomTom) is excluded. */
    routes[1].speed_kmh = 0.0;
    assert(planner_rank_routes(routes, 2, closures, 1, &res) == STATUS_OK);
    assert(res.ranked_count == 0);
    assert(res.best_index == -1);
    planner_result_free(&res);
}

int main(void) {
    test_ranking_and_tiebreak();
    test_closures_and_zero_speed();
    printf("test_planner: ALL PASSED\n");
    return 0;
}
