#include "sim.h"
#include "test_util.h"
#include <math.h>

static Graph *build_line_graph_fixture(DemandStop stops_out[8]) {
  Graph *g = graph_create();
  if (!g)
    return NULL;

  double lat = 12.9716;
  double lng0 = 77.5946;

  for (int i = 0; i < 8; i++) {
    char name[32];
    snprintf(name, sizeof(name), "Stop %d", i);
    graph_add_node(g, (int64_t)(1000 + i), lat, lng0 + (double)i * 0.001, name,
                   1);
  }

  for (int i = 0; i < 7; i++) {
    double d = graph_haversine_m(lat, lng0 + (double)i * 0.001, lat,
                                 lng0 + (double)(i + 1) * 0.001);
    char e_fwd[16], e_rev[16];
    snprintf(e_fwd, sizeof(e_fwd), "e%d_%d", i, i + 1);
    snprintf(e_rev, sizeof(e_rev), "e%d_%d", i + 1, i);
    graph_add_edge(g, i, i + 1, d, 100.0, e_fwd, ROAD_PRIMARY);
    graph_add_edge(g, i + 1, i, d, 100.0, e_rev, ROAD_PRIMARY);
  }

  if (stops_out) {
    for (int i = 0; i < 8; i++) {
      stops_out[i].node = (size_t)i;
      stops_out[i].type = (i < 4) ? STOP_OFFICE : STOP_RESIDENTIAL;
      stops_out[i].scale = 0.75 + (double)i / 8.0;
      snprintf(stops_out[i].name, sizeof(stops_out[i].name), "Stop %d", i);
      stops_out[i].lat = lat;
      stops_out[i].lng = lng0 + (double)i * 0.001;
    }
  }
  return g;
}

static NetworkModel *build_line_network(Graph *g, DemandStop *stops,
                                        size_t n_routes) {
  NetworkConfig ncfg;
  network_config_default(&ncfg);
  ncfg.n_routes = n_routes;
  ncfg.dwell_s_per_stop = 20.0;
  ncfg.build_matrix = 1;
  NetworkModel *net = NULL;
  Status st = network_build(g, stops, 8, &ncfg, &net);
  if (st != STATUS_OK)
    return NULL;
  return net;
}

/*
 * Hand-derived timeline for Bus 0 on Route 0 (stops 0, 1, 2, 3):
 * Leg times: 0->1: 100s, 1->2: 100s, 2->3: 100s, 3->0: 300s.
 * Dwell time: 20s.
 * Cycle time: (100+100+100+300) + 4 * 20 = 600 + 80 = 680s.
 *
 * t0 = 360 * 60 = 21600s:
 * ARRIVE stop 0 at 21600s
 * DEPART stop 0 at 21620s
 * ARRIVE stop 1 at 21720s
 * DEPART stop 1 at 21740s
 * ARRIVE stop 2 at 21840s (364 min)
 * DEPART stop 2 at 21860s
 * ARRIVE stop 3 at 21960s (366 min)
 * DEPART stop 3 at 21980s
 * ARRIVE stop 0 at 22280s (second loop)
 * ARRIVE stop 1 at 22400s
 * ARRIVE stop 2 at 22520s (375.333 min)
 */
static void get_scripted_config(SimConfig *c) {
  sim_config_default(c);
  c->arrivals_enabled = 0;
  c->dwell_s = 20.0;
  c->per_pax_s = 0.0;
  c->travel_noise = 0.0;
  c->bus_capacity = 100;
  c->n_buses = 2;
  c->n_reserve = 0;
  c->apply_traffic = 0;
  c->warmup_min = 0.0;
  c->slice_min = 15.0;
  c->start_min = 360.0;
  c->end_min = 1320.0;
  c->policy = SIM_POLICY_FIXED_EQUAL;
}


static NetworkModel *net;
static SimConfig cfg;

static Sim *create_sim(void) {
    Sim *sim = NULL;
    TEST_ASSERT_EQ_INT(sim_create(net, &cfg, &sim), STATUS_OK);
    return sim;
}

static void defaults(void) {
    Sim *s = create_sim();
    TEST_ASSERT_EQ_INT(cfg.ride_pattern, SIM_RIDE_UNIFORM);
    TEST_ASSERT_EQ_INT(sim_set_ride_pattern(s, 9, 1), STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(sim_set_ride_pattern(s, SIM_RIDE_FIXED, 0), STATUS_ERR_INVALID);
    for (size_t i = 0; i < 8; i++) TEST_ASSERT(sim_stop_multiplier(s, i) == 1.0);
    TEST_ASSERT_EQ_INT(sim_set_stop_multiplier(s, 1, 11), STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(sim_set_all_multipliers(s, -1), STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(sim_set_stop_multiplier(s, 0, NAN), STATUS_ERR_INVALID);
    TEST_ASSERT(sim_stop_multiplier(s, 8) == -1.0);
    sim_destroy(s);
}

static size_t arrivals(Sim *s, size_t stop) {
    size_t total = 0;
    for (int h = 0; h < 24; h++) total += sim_stop_hour_arrivals(s, stop, h);
    return total;
}

static void multipliers(void) {
    cfg.arrivals_enabled = 1;
    Sim *s = create_sim();
    TEST_ASSERT_EQ_INT(sim_set_stop_multiplier(s, 1, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 400), STATUS_OK);
    TEST_ASSERT_EQ_INT(arrivals(s, 1), 0);
    size_t generated = arrivals(s, 0);
    TEST_ASSERT(generated > 0);
    TEST_ASSERT_EQ_INT(sim_set_all_multipliers(s, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_set_stop_multiplier(s, 1, 10), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 404), STATUS_OK);
    TEST_ASSERT_EQ_INT(arrivals(s, 1), 0);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 420), STATUS_OK);
    TEST_ASSERT(arrivals(s, 1) > 0);
    TEST_ASSERT_EQ_INT(arrivals(s, 0), generated);
    sim_destroy(s);

    /* Independent Poisson means add, and their sum has variance equal to its mean. */
    Sim *a = create_sim(), *b = create_sim();
    TEST_ASSERT_EQ_INT(sim_set_all_multipliers(a, 2), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_set_all_multipliers(b, 2), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_to_end(a), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_to_end(b), STATUS_OK);
    double mean = 0;
    size_t total = 0;
    for (size_t i = 0; i < 8; i++) {
        const DemandStop *ds = network_stop(net, i);
        for (double m = cfg.start_min; m < cfg.end_min; m += cfg.slice_min)
            mean += 2 * demand_expected(ds->type, ds->scale, (int)(m / 60),
                                        cfg.day_type, cfg.rain, 0) * cfg.slice_min / 60;
        for (int h = 0; h < 24; h++)
            TEST_ASSERT_EQ_INT(sim_stop_hour_arrivals(a, i, h), sim_stop_hour_arrivals(b, i, h));
        for (size_t j = 0; j < 8; j++) TEST_ASSERT_EQ_INT(sim_od_count(a,i,j), sim_od_count(b,i,j));
        total += arrivals(a, i);
    }
    TEST_ASSERT_EQ_INT(sim_series_count(a), sim_series_count(b));
    for (size_t i = 0; i < sim_series_count(a); i++) {
        SimSeriesPoint x, y;
        TEST_ASSERT_EQ_INT(sim_series_point(a, i, &x), STATUS_OK);
        TEST_ASSERT_EQ_INT(sim_series_point(b, i, &y), STATUS_OK);
        TEST_ASSERT(x.t_min == y.t_min && x.arrived == y.arrived && x.boarded == y.boarded &&
                    x.waiting == y.waiting && x.mean_wait_boarded_s == y.mean_wait_boarded_s &&
                    x.full_bus_events == y.full_bus_events && x.buses_running == y.buses_running);
    }
    TEST_ASSERT(fabs((double)total - mean) <= 5 * sqrt(mean));
    sim_destroy(a);
    sim_destroy(b);
    cfg.arrivals_enabled = 0;
}

static void flows(void) {
    cfg.warmup_min = 15; /* All three passengers are excluded from legacy totals. */
    Sim *s = create_sim();
    TEST_ASSERT_EQ_INT(sim_set_all_multipliers(s, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 2, 21610, 1, 1), STATUS_OK);
    SimStopFlow f;
    TEST_ASSERT_EQ_INT(sim_run_until(s, 361), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_stop_flow(s, 2, &f), STATUS_OK);
    TEST_ASSERT(f.waiting == 1 && f.oldest_wait_s == 21660 - 21610);
    sim_destroy(s);
    s = create_sim();
    TEST_ASSERT_EQ_INT(sim_set_all_multipliers(s, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 1, 21610, 2, 2), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 362), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_od_count(s, 1, 3), 2);
    TEST_ASSERT_EQ_INT(sim_stop_flow(s, 1, &f), STATUS_OK);
    TEST_ASSERT(f.boarded == 2 && f.oldest_wait_s == 0);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 365), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_stop_flow(s, 3, &f), STATUS_OK);
    TEST_ASSERT_EQ_INT(f.alighted, 0);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 366), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_stop_flow(s, 3, &f), STATUS_OK);
    TEST_ASSERT_EQ_INT(f.alighted, 2);
    sim_destroy(s);
    cfg.warmup_min = 0;
}

static void patterns(void) {
    cfg.ride_pattern = SIM_RIDE_LONG;
    Sim *s = create_sim();
    /* Four stops give max ride 3. From stop 1 the hub also takes 3 legs. */
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 0, 21600, 5, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_set_ride_pattern(s, SIM_RIDE_HUB, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 1, 21600, 4, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 0, 21600, 1, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 360), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_od_count(s, 0, 3), 6);
    TEST_ASSERT_EQ_INT(sim_set_ride_pattern(s, SIM_RIDE_FIXED, 2), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 1, 21601, 3, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 362), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_od_count(s, 1, 0), 4);
    TEST_ASSERT_EQ_INT(sim_od_count(s, 1, 3), 3);
    sim_destroy(s);

    cfg.ride_pattern = SIM_RIDE_SHORT;
    s = create_sim();
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 0, 21600, 200, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 375), STATUS_OK); /* Two 100-seat visits. */
    size_t one = sim_od_count(s, 0, 1), two = sim_od_count(s, 0, 2);
    TEST_ASSERT(one && two && one + two == 200);
    sim_destroy(s);
    cfg.ride_pattern = SIM_RIDE_UNIFORM;
}

static void series(void) {
    Sim *s = create_sim();
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 2, 21610, 1, 1), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 374), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_series_count(s), 0);
    TEST_ASSERT_EQ_INT(sim_run_to_end(s), STATUS_OK);
    /* 64 slices, 63 interior boundaries. Stop 2 boards at 21600+2*(100+20). */
    TEST_ASSERT_EQ_INT(sim_series_count(s), 63);
    SimSeriesPoint p;
    TEST_ASSERT_EQ_INT(sim_series_point(s, 0, &p), STATUS_OK);
    TEST_ASSERT(p.t_min == 375 && p.arrived == 1 && p.boarded == 1 && p.waiting == 0);
    TEST_ASSERT(p.mean_wait_boarded_s == 21840-21610 && p.buses_running == 2 && !p.full_bus_events);
    size_t boarded;
    double mean;
    TEST_ASSERT_EQ_INT(sim_series_route(s, 0, 0, &boarded, &mean), STATUS_OK);
    TEST_ASSERT(boarded == 1 && mean == 230);
    TEST_ASSERT_EQ_INT(sim_series_route(s, 0, 1, &boarded, &mean), STATUS_OK);
    TEST_ASSERT(boarded == 0 && mean == 0);
    TEST_ASSERT_EQ_INT(sim_series_point(s, 1, &p), STATUS_OK);
    TEST_ASSERT(p.t_min == 390 && !p.arrived && !p.boarded && !p.waiting &&
                p.mean_wait_boarded_s == 0 && !p.full_bus_events && p.buses_running == 2);
    TEST_ASSERT_EQ_INT(sim_series_point(s, 63, &p), STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(sim_series_route(s, 0, 2, &boarded, &mean), STATUS_ERR_INVALID);
    sim_destroy(s);
}

static void destroy_mid_run(void) {
    cfg.arrivals_enabled = 1;
    Sim *s = create_sim();
    TEST_ASSERT_EQ_INT(sim_run_until(s, 378), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_series_count(s), 1);
    sim_destroy(s); /* Pending arrivals, queued passengers and history are owned by s. */
}

int main(void) {
    DemandStop stops[8];
    Graph *g = build_line_graph_fixture(stops);
    net = build_line_network(g, stops, 2);
    if (!net) return 1;
    get_scripted_config(&cfg);
    RUN_TEST(defaults);
    RUN_TEST(multipliers);
    RUN_TEST(flows);
    RUN_TEST(patterns);
    RUN_TEST(series);
    RUN_TEST(destroy_mid_run);
    network_destroy(net);
    graph_destroy(g);
    return test_summary();
}
