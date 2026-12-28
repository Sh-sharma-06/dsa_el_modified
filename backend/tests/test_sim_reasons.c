/**
 * @file test_sim_reasons.c
 * @brief Tests for queue-aware reallocation, online nowcasting, move reasons,
 *        and live A* deadhead routing in the simulation engine.
 */

#include "ai_demand.h"
#include "anomaly.h"
#include "demand_model.h"
#include "fleet_alloc.h"
#include "graph.h"
#include "network.h"
#include "nowcast.h"
#include "sim.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int g_tests_run = 0;
static int g_tests_passed = 0;
static int g_tests_failed = 0;
static int g_assertions_run = 0;
static int g_assertions_failed = 0;

#define ASSERT_TRUE(cond)                                                      \
  do {                                                                         \
    g_assertions_run++;                                                        \
    if (!(cond)) {                                                             \
      printf("FAILED assertion at %s:%d: %s\n", __FILE__, __LINE__, #cond);    \
      g_assertions_failed++;                                                   \
      return;                                                                  \
    }                                                                          \
  } while (0)

#define ASSERT_EQ(a, b)                                                        \
  do {                                                                         \
    g_assertions_run++;                                                        \
    if ((a) != (b)) {                                                          \
      printf("FAILED assertion at %s:%d: %s == %s (%lld != %lld)\n", __FILE__, \
             __LINE__, #a, #b, (long long)(a), (long long)(b));                \
      g_assertions_failed++;                                                   \
      return;                                                                  \
    }                                                                          \
  } while (0)

#define ASSERT_APPROX(a, b, eps)                                               \
  do {                                                                         \
    g_assertions_run++;                                                        \
    if (fabs((double)(a) - (double)(b)) > (double)(eps)) {                     \
      printf("FAILED assertion at %s:%d: %s ~= %s (|%f - %f| > %f)\n",         \
             __FILE__, __LINE__, #a, #b, (double)(a), (double)(b),             \
             (double)(eps));                                                   \
      g_assertions_failed++;                                                   \
      return;                                                                  \
    }                                                                          \
  } while (0)

#define ASSERT_NOT_NULL(ptr)                                                   \
  do {                                                                         \
    g_assertions_run++;                                                        \
    if ((ptr) == NULL) {                                                       \
      printf("FAILED assertion at %s:%d: %s != NULL\n", __FILE__, __LINE__,    \
             #ptr);                                                            \
      g_assertions_failed++;                                                   \
      return;                                                                  \
    }                                                                          \
  } while (0)

#define TEST_START(name)                                                       \
  do {                                                                         \
    g_tests_run++;                                                             \
    printf("[RUN ] %s\n", name);                                               \
  } while (0)

#define TEST_PASS()                                                            \
  do {                                                                         \
    g_tests_passed++;                                                          \
    printf("[PASS] %s\n", __func__);                                           \
  } while (0)

#define RUN_TEST(fn)                                                           \
  do {                                                                         \
    int failed_before = g_assertions_failed;                                   \
    fn();                                                                      \
    if (g_assertions_failed > failed_before) {                                 \
      g_tests_failed++;                                                        \
      printf("[FAIL] %s\n", #fn);                                              \
    }                                                                          \
  } while (0)

static int test_summary(void) {
  printf("----------------------------------------\n");
  printf("Tests run: %d | Passed: %d | Failed: %d\n", g_tests_run,
         g_tests_passed, g_tests_failed);
  printf("Assertions run: %d | Failed: %d\n", g_assertions_run,
         g_assertions_failed);
  printf("----------------------------------------\n");
  return (g_tests_failed == 0 && g_assertions_failed == 0) ? 0 : 1;
}

static Graph *build_line_graph_fixture(DemandStop stops_out[8]) {
  Graph *g = graph_create();
  if (!g) return NULL;

  double lat = 12.9716;
  double lng0 = 77.5946;

  for (int i = 0; i < 8; i++) {
    char name[32];
    snprintf(name, sizeof(name), "Stop %d", i);
    graph_add_node(g, (int64_t)(1000 + i), lat, lng0 + (double)i * 0.001, name, 1);
  }

  for (int i = 0; i < 7; i++) {
    double d = graph_haversine_m(lat, lng0 + (double)i * 0.001,
                                 lat, lng0 + (double)(i + 1) * 0.001);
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
      stops_out[i].scale = 1.0;
      snprintf(stops_out[i].name, sizeof(stops_out[i].name), "Stop %d", i);
      stops_out[i].lat = lat;
      stops_out[i].lng = lng0 + (double)i * 0.001;
    }
  }
  return g;
}

static NetworkModel *build_line_network(Graph *g, DemandStop *stops, size_t n_routes) {
  NetworkConfig ncfg;
  network_config_default(&ncfg);
  ncfg.n_routes = n_routes;
  ncfg.dwell_s_per_stop = 20.0;
  ncfg.build_matrix = 1;
  NetworkModel *net = NULL;
  if (network_build(g, stops, 8, &ncfg, &net) != STATUS_OK) return NULL;
  return net;
}

static void get_two_route_demand_fixture(Graph **g_out, NetworkModel **net_out,
                                         DemandStop stops[8], double *d0_out, double *d1_out) {
  *g_out = build_line_graph_fixture(stops);
  for (int i = 0; i < 4; i++) {
    stops[i].type = STOP_OFFICE;
    stops[i].scale = 1.8;
  }
  for (int i = 4; i < 8; i++) {
    stops[i].type = STOP_RESIDENTIAL;
    stops[i].scale = 0.6;
  }
  *net_out = build_line_network(*g_out, stops, 2);

  double d0 = 0.0, d1 = 0.0;
  for (int i = 0; i < 4; i++) {
    d0 += demand_expected(stops[i].type, stops[i].scale, 8, DAY_WEEKDAY, 0, 0);
  }
  for (int i = 4; i < 8; i++) {
    d1 += demand_expected(stops[i].type, stops[i].scale, 8, DAY_WEEKDAY, 0, 0);
  }
  if (d0_out) *d0_out = d0;
  if (d1_out) *d1_out = d1;
}

static void get_scripted_config(SimConfig *c) {
  sim_config_default(c);
  c->arrivals_enabled = 0;
  c->dwell_s = 20.0;
  c->per_pax_s = 0.0;
  c->travel_noise = 0.0;
  c->bus_capacity = 100;
  c->n_buses = 6;
  c->n_reserve = 0;
  c->apply_traffic = 0;
  c->warmup_min = 0.0;
  c->slice_min = 15.0;
  c->start_min = 480.0;
  c->end_min = 600.0;
  c->policy = SIM_POLICY_FIXED_EQUAL;
}

/* 1. Old behaviour: nowcast 0 + GREEDY_MARGINAL matches network_route_demands */
static void test_old_behavior_demand_match(void) {
  TEST_START("test_old_behavior_demand_match");

  DemandStop stops[8];
  Graph *g = NULL;
  NetworkModel *net = NULL;
  double d0 = 0.0, d1 = 0.0;
  get_two_route_demand_fixture(&g, &net, stops, &d0, &d1);
  ASSERT_NOT_NULL(g);
  ASSERT_NOT_NULL(net);

  double net_demands[2] = {0.0, 0.0};
  ASSERT_EQ(network_route_demands(net, NULL, 8, DAY_WEEKDAY, 0, NULL, 0, net_demands), STATUS_OK);
  ASSERT_APPROX(net_demands[0], d0, 1e-9);
  ASSERT_APPROX(net_demands[1], d1, 1e-9);

  SimConfig c;
  get_scripted_config(&c);
  c.policy = SIM_POLICY_GREEDY_MARGINAL;
  c.nowcast = 0;

  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);
  ASSERT_EQ(sim_force_decision(s, NULL), STATUS_OK);

  double dec_demands[2] = {0.0, 0.0};
  double dec_cycles[2] = {0.0, 0.0};
  SimDecisionInfo info;
  ASSERT_EQ(sim_last_decision(s, 2, dec_demands, dec_cycles, NULL, NULL, &info), STATUS_OK);
  ASSERT_APPROX(dec_demands[0], d0, 1e-9);
  ASSERT_APPROX(dec_demands[1], d1, 1e-9);
  ASSERT_APPROX(dec_cycles[0], 680.0, 1e-9);
  ASSERT_APPROX(dec_cycles[1], 680.0, 1e-9);

  sim_destroy(s);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/*
 * 2. Queue-aware policy derivation (D0 ~= 191.2, D1 ~= 33.58, equal cycles 680s):
 *    Minimum 1 bus per route => start at [1, 1], 4 buses left to assign.
 *    Marginal priority is D * 680 / (c * (c + 1)).
 *    - Step 1 (from [1,1]): route 0 p = D0*680/2 ~= 65008 vs route 1 p = D1*680/2 ~= 11417 => [2,1]
 *    - Step 2 (from [2,1]): route 0 p = D0*680/6 ~= 21669 vs route 1 p = D1*680/2 ~= 11417 => [3,1]
 *    - Step 3 (from [3,1]): route 0 p = D0*680/12 ~= 10835 vs route 1 p = D1*680/2 ~= 11417 => [3,2]
 *    - Step 4 (from [3,2]): route 0 p = D0*680/12 ~= 10835 vs route 1 p = D1*680/6 ~= 3806  => [4,2]
 *    After injecting 400 passengers at stop 5 (route 1) at t0 = 28800s:
 *    effective route-1 demand becomes D1 + 2.0 * 400 = D1 + 800 ~= 833.58, so
 *    wait proxy D0*680/(2*c0) + (D1+800)*680/(2*c1) is minimized at [2, 4].
 */
static void test_queue_policy_reacts_to_backlog(void) {
  TEST_START("test_queue_policy_reacts_to_backlog");

  DemandStop stops[8];
  Graph *g = NULL;
  NetworkModel *net = NULL;
  double d0 = 0.0, d1 = 0.0;
  get_two_route_demand_fixture(&g, &net, stops, &d0, &d1);
  ASSERT_NOT_NULL(net);

  /* Brute-force verify baseline optimum [4, 2] */
  double best_base = 1e30;
  int opt_base_c0 = 0, opt_base_c1 = 0;
  for (int c0 = 1; c0 <= 5; c0++) {
    int c1 = 6 - c0;
    double obj = (d0 * 680.0) / (2.0 * (double)c0) + (d1 * 680.0) / (2.0 * (double)c1);
    if (obj < best_base) {
      best_base = obj;
      opt_base_c0 = c0;
      opt_base_c1 = c1;
    }
  }
  ASSERT_EQ(opt_base_c0, 4);
  ASSERT_EQ(opt_base_c1, 2);

  /* Brute-force verify post-injection optimum [2, 4] */
  double d1_q = d1 + 2.0 * 400.0;
  double best_q = 1e30;
  int opt_q_c0 = 0, opt_q_c1 = 0;
  for (int c0 = 1; c0 <= 5; c0++) {
    int c1 = 6 - c0;
    double obj = (d0 * 680.0) / (2.0 * (double)c0) + (d1_q * 680.0) / (2.0 * (double)c1);
    if (obj < best_q) {
      best_q = obj;
      opt_q_c0 = c0;
      opt_q_c1 = c1;
    }
  }
  ASSERT_EQ(opt_q_c0, 2);
  ASSERT_EQ(opt_q_c1, 4);

  /* Run with GREEDY_QUEUE */
  SimConfig c;
  get_scripted_config(&c);
  c.policy = SIM_POLICY_GREEDY_QUEUE;

  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);
  ASSERT_EQ(sim_route_bus_count(s, 0), 4u);
  ASSERT_EQ(sim_route_bus_count(s, 1), 2u);

  size_t moves = 99;
  ASSERT_EQ(sim_force_decision(s, &moves), STATUS_OK);
  SimDecisionInfo info;
  ASSERT_EQ(sim_last_decision(s, 0, NULL, NULL, NULL, NULL, &info), STATUS_OK);
  ASSERT_EQ(info.outcome, 1); /* no change (hysteresis) */
  ASSERT_EQ(moves, 0u);
  ASSERT_EQ(info.moves, 0u);

  double t0_s = 480.0 * 60.0;
  ASSERT_EQ(sim_inject_arrivals(s, 5, t0_s, 400, 1), STATUS_OK);
  ASSERT_EQ(sim_force_decision(s, &moves), STATUS_OK);

  double dem[2] = {0.0, 0.0};
  int before[2] = {0, 0};
  int targets[2] = {0, 0};
  ASSERT_EQ(sim_last_decision(s, 2, dem, NULL, before, targets, &info), STATUS_OK);
  ASSERT_EQ(before[0], 4);
  ASSERT_EQ(before[1], 2);
  ASSERT_EQ(targets[0], 2);
  ASSERT_EQ(targets[1], 4);
  ASSERT_EQ(info.outcome, 0);
  ASSERT_EQ(moves, 2u);
  ASSERT_EQ(info.moves, 2u);
  ASSERT_APPROX(dem[1], d1 + 800.0, 1e-9);
  sim_destroy(s);

  /* Same injection under GREEDY_MARGINAL leaves targets [4, 2] */
  c.policy = SIM_POLICY_GREEDY_MARGINAL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(s, 5, t0_s, 400, 1), STATUS_OK);
  ASSERT_EQ(sim_force_decision(s, &moves), STATUS_OK);
  ASSERT_EQ(sim_last_decision(s, 2, dem, NULL, before, targets, &info), STATUS_OK);
  ASSERT_EQ(targets[0], 4);
  ASSERT_EQ(targets[1], 2);
  ASSERT_EQ(info.outcome, 1);
  ASSERT_EQ(moves, 0u);

  sim_destroy(s);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/*
 * 3. Nowcaster in the simulation:
 *    All 8 stops OFFICE scale 1.0, MA predictor trained on 3 days, arrivals ON,
 *    anomaly OFF, stop 1 multiplier = 3.0, 30 seeds 1000..1029, run 4 slices
 *    from start 480 to 540 (all four windows in hour 8).
 *    For every stop s, e_s = dp_predict(..., hour 8) * 15/60,
 *    t_s = demand_expected(..., hour 8) * 15/60 * mult_s,
 *    and the recurrence over k = 1..4 is:
 *      alpha_0 = 8, beta_0 = 8;
 *      alpha_k = 0.8 * alpha_(k-1) + 1.6 + t_s,
 *      beta_k  = 0.8 * beta_(k-1)  + 1.6 + e_s,
 *      r_s = alpha_4 / beta_4.
 *    Note: an untouched stop reads actual/forecast, which differs from 1.0 when the forecast is biased.
 *    The 30-seed mean of sim_nowcast_multiplier(s) must lie within max(0.3, 4 * SE) of r_s
 *    for every stop s, r_s[1] > max_{s != 1} r_s[s] + 0.5, and obs_mean[1] > max_{s != 1} obs_mean[s] + 0.3.
 */
static void test_nowcast_in_sim_adapts_stop_multiplier(void) {
  TEST_START("test_nowcast_in_sim_adapts_stop_multiplier");

  DemandStop stops[8];
  Graph *g = build_line_graph_fixture(stops);
  for (int i = 0; i < 8; i++) {
    stops[i].type = STOP_OFFICE;
    stops[i].scale = 1.0;
  }
  NetworkModel *net = build_line_network(g, stops, 2);

  DemandRow *rows = NULL;
  size_t n_rows = 0;
  ASSERT_EQ(demand_generate(stops, 8, 42, 3, &rows, &n_rows), STATUS_OK);
  DemandPredictor *dp = dp_train_moving_avg(rows, n_rows);
  ASSERT_TRUE(dp != NULL);

  double e_s[8];
  double t_s[8];
  double r_s[8];
  for (size_t s = 0; s < 8; s++) {
    double mult_s = (s == 1) ? 3.0 : 1.0;
    e_s[s] = dp_predict(dp, (int)stops[s].node, stops[s].type, stops[s].scale,
                        8, DAY_WEEKDAY, 0, 0) * (15.0 / 60.0);
    t_s[s] = demand_expected(stops[s].type, stops[s].scale,
                             8, DAY_WEEKDAY, 0, 0) * (15.0 / 60.0) * mult_s;
    double alpha = 8.0;
    double beta = 8.0;
    for (int k = 0; k < 4; k++) {
      alpha = 0.8 * alpha + 1.6 + t_s[s];
      beta = 0.8 * beta + 1.6 + e_s[s];
    }
    r_s[s] = alpha / beta;
  }

  const int n_seeds = 30;
  double vals[8][30];
  for (int idx = 0; idx < n_seeds; idx++) {
    uint64_t seed = UINT64_C(1000) + (uint64_t)idx;
    SimConfig c;
    get_scripted_config(&c);
    c.seed = seed;
    c.start_min = 480.0;
    c.end_min = 600.0;
    c.arrivals_enabled = 1;
    c.anomaly_detect = 0;
    c.policy = SIM_POLICY_FIXED_EQUAL;
    c.predictor = dp;
    c.nowcast = 1;

    Sim *sim = NULL;
    ASSERT_EQ(sim_create(net, &c, &sim), STATUS_OK);
    ASSERT_EQ(sim_set_stop_multiplier(sim, 1, 3.0), STATUS_OK);
    ASSERT_EQ(sim_run_until(sim, 540.0), STATUS_OK);

    for (size_t s = 0; s < 8; s++) {
      vals[s][idx] = sim_nowcast_multiplier(sim, s);
    }
    sim_destroy(sim);
  }

  double mean_s[8];
  double se_s[8];
  double tol_s[8];
  for (size_t s = 0; s < 8; s++) {
    double sum = 0.0;
    for (int idx = 0; idx < n_seeds; idx++) {
      sum += vals[s][idx];
    }
    mean_s[s] = sum / (double)n_seeds;
    double sq = 0.0;
    for (int idx = 0; idx < n_seeds; idx++) {
      double d = vals[s][idx] - mean_s[s];
      sq += d * d;
    }
    se_s[s] = sqrt((sq / (double)(n_seeds - 1)) / (double)n_seeds);
    tol_s[s] = (4.0 * se_s[s] > 0.3) ? (4.0 * se_s[s]) : 0.3;
    printf("  stop %zu: e_s=%.4f t_s=%.4f r_s=%.4f obs_mean=%.4f se=%.4f tol=%.4f\n",
           s, e_s[s], t_s[s], r_s[s], mean_s[s], se_s[s], tol_s[s]);
  }

  double max_other_r = 0.0;
  double max_other_obs = 0.0;
  for (size_t s = 0; s < 8; s++) {
    if (s == 1) continue;
    if (r_s[s] > max_other_r) max_other_r = r_s[s];
    if (mean_s[s] > max_other_obs) max_other_obs = mean_s[s];
  }
  ASSERT_TRUE(r_s[1] > max_other_r + 0.5);
  ASSERT_TRUE(mean_s[1] > max_other_obs + 0.3);
  for (size_t s = 0; s < 8; s++) {
    ASSERT_APPROX(mean_s[s], r_s[s], tol_s[s]);
  }

  dp_destroy(dp);
  free(rows);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/* 4. Anomaly independence: nowcast 0 vs 1 produces identical flag lists */
static void test_nowcast_anomaly_independence(void) {
  TEST_START("test_nowcast_anomaly_independence");

  DemandStop stops[8];
  Graph *g = build_line_graph_fixture(stops);
  NetworkModel *net = build_line_network(g, stops, 2);

  SimConfig c0;
  get_scripted_config(&c0);
  c0.seed = 99;
  c0.start_min = 360.0;
  c0.end_min = 480.0;
  c0.arrivals_enabled = 1;
  c0.anomaly_detect = 1;
  c0.anomaly_dispatch = 0;
  c0.policy = SIM_POLICY_GREEDY_MARGINAL;
  c0.nowcast = 0;

  SimConfig c1 = c0;
  c1.nowcast = 1;

  Sim *s0 = NULL, *s1 = NULL;
  ASSERT_EQ(sim_create(net, &c0, &s0), STATUS_OK);
  ASSERT_EQ(sim_create(net, &c1, &s1), STATUS_OK);

  /* Inject a surge at stop 1 so at least one anomaly flag triggers */
  ASSERT_EQ(sim_set_stop_multiplier(s0, 1, 5.0), STATUS_OK);
  ASSERT_EQ(sim_set_stop_multiplier(s1, 1, 5.0), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(s0, 1, 360.0 * 60.0, 150, 1), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(s1, 1, 360.0 * 60.0, 150, 1), STATUS_OK);

  ASSERT_EQ(sim_run_to_end(s0), STATUS_OK);
  ASSERT_EQ(sim_run_to_end(s1), STATUS_OK);

  size_t n0 = sim_flag_count(s0);
  size_t n1 = sim_flag_count(s1);
  ASSERT_TRUE(n0 > 0);
  ASSERT_EQ(n0, n1);

  for (size_t i = 0; i < n0; i++) {
    AnomalyFlag f0, f1;
    ASSERT_EQ(sim_flag(s0, i, &f0), STATUS_OK);
    ASSERT_EQ(sim_flag(s1, i, &f1), STATUS_OK);
    ASSERT_EQ(f0.stop, f1.stop);
    ASSERT_EQ(f0.observed, f1.observed);
    ASSERT_APPROX(f0.expected, f1.expected, 1e-12);
    ASSERT_APPROX(f0.z_score, f1.z_score, 1e-12);
  }

  sim_destroy(s0);
  sim_destroy(s1);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/* 5. Runtime nowcast toggle, off multiplier, error cases, and empty decision */
static void test_nowcast_toggle_and_errors(void) {
  TEST_START("test_nowcast_toggle_and_errors");

  DemandStop stops[8];
  Graph *g = build_line_graph_fixture(stops);
  NetworkModel *net = build_line_network(g, stops, 2);

  SimConfig c;
  get_scripted_config(&c);
  c.start_min = 360.0;
  c.end_min = 420.0;
  c.arrivals_enabled = 1;
  c.nowcast = 0;

  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);
  ASSERT_EQ(sim_nowcast_enabled(s), 0);

  SimDecisionInfo info;
  ASSERT_EQ(sim_last_decision(s, 0, NULL, NULL, NULL, NULL, &info), STATUS_ERR_EMPTY);

  for (size_t i = 0; i < 8; i++) {
    ASSERT_APPROX(sim_nowcast_multiplier(s, i), 1.0, 1e-12);
  }

  double a = -1.0, b = -1.0, m = -1.0;
  ASSERT_EQ(sim_nowcast_state(s, 99, &a, &b, &m), STATUS_ERR_INVALID);
  ASSERT_APPROX(m, 1.0, 1e-12);
  ASSERT_APPROX(sim_nowcast_multiplier(s, 99), 1.0, 1e-12);

  ASSERT_EQ(sim_set_nowcast(s, 1), STATUS_OK);
  ASSERT_EQ(sim_nowcast_enabled(s), 1);
  ASSERT_EQ(sim_nowcast_state(s, 0, &a, &b, &m), STATUS_OK);
  ASSERT_APPROX(a, 8.0, 1e-12);
  ASSERT_APPROX(b, 8.0, 1e-12);
  ASSERT_APPROX(m, 1.0, 1e-12);

  ASSERT_EQ(sim_set_stop_multiplier(s, 0, 4.0), STATUS_OK);
  ASSERT_EQ(sim_run_until(s, 390.0), STATUS_OK);
  ASSERT_EQ(sim_nowcast_state(s, 0, &a, &b, &m), STATUS_OK);
  ASSERT_TRUE(a != 8.0 || b != 8.0);

  ASSERT_EQ(sim_set_nowcast(s, 0), STATUS_OK);
  ASSERT_EQ(sim_nowcast_enabled(s), 0);
  ASSERT_APPROX(sim_nowcast_multiplier(s, 0), 1.0, 1e-12);

  /* Re-enabling starts fresh from the prior */
  ASSERT_EQ(sim_set_nowcast(s, 1), STATUS_OK);
  ASSERT_EQ(sim_nowcast_enabled(s), 1);
  ASSERT_EQ(sim_nowcast_state(s, 0, &a, &b, &m), STATUS_OK);
  ASSERT_APPROX(a, 8.0, 1e-12);
  ASSERT_APPROX(b, 8.0, 1e-12);
  ASSERT_APPROX(m, 1.0, 1e-12);

  ASSERT_EQ(sim_set_nowcast(NULL, 1), STATUS_ERR_NULL);
  ASSERT_EQ(sim_nowcast_state(NULL, 0, &a, &b, &m), STATUS_ERR_NULL);
  ASSERT_EQ(sim_last_decision(NULL, 0, NULL, NULL, NULL, NULL, &info), STATUS_ERR_NULL);

  sim_destroy(s);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/* Helper for FIXTURE A: T1 worked example */
static void setup_fixture_a(Graph **g_out, NetworkModel **net_out,
                            DemandStop stops[8], SimConfig *c_out) {
  *g_out = build_line_graph_fixture(stops);
  *net_out = build_line_network(*g_out, stops, 2);
  get_scripted_config(c_out);
  c_out->start_min = 360.0;
  c_out->end_min = 600.0;
  c_out->n_buses = 3;
  c_out->n_reserve = 0;
  c_out->initial_spacing = SIM_SPACING_BY_STOP;
  c_out->policy = SIM_POLICY_FIXED_EQUAL;
}

static void block_edges_between(Graph *g, int u, int v) {
  size_t du = graph_out_degree(g, u);
  for (size_t k = 0; k < du; k++) {
    int eid = graph_out_edge(g, u, k);
    const Edge *e = graph_edge(g, eid);
    if (e && e->to == v) graph_set_blocked(g, eid, 1);
  }
  size_t dv = graph_out_degree(g, v);
  for (size_t k = 0; k < dv; k++) {
    int eid = graph_out_edge(g, v, k);
    const Edge *e = graph_edge(g, eid);
    if (e && e->to == u) graph_set_blocked(g, eid, 1);
  }
}

/*
 * 6. MATRIX mode, DUMP on Fixture A:
 *    Bus 1 starts at stop 2, boards 1 pax at 21600s, departs 21620s, arrives stop 3 at 21720s (362.0 min).
 *    Pending move to route 1 executes via matrix: entry_stop 4, deadhead_s 100, astar_nodes 0,
 *    kind 1 (manual), executed 1, cancelled 0, forced_dumps 1, bus state DEADHEAD.
 */
static void test_move_reason_matrix_dump(void) {
  TEST_START("test_move_reason_matrix_dump");

  DemandStop stops[8];
  Graph *g = NULL;
  NetworkModel *net = NULL;
  SimConfig c;
  setup_fixture_a(&g, &net, stops, &c);
  ASSERT_NOT_NULL(g);
  ASSERT_NOT_NULL(net);

  c.reassign_mode = SIM_REASSIGN_DUMP;
  c.deadhead_mode = SIM_DEADHEAD_MATRIX;

  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(s, 2, 21600.0, 1, 3), STATUS_OK);
  ASSERT_EQ(sim_run_until(s, 360.0), STATUS_OK);
  ASSERT_EQ(sim_request_move(s, 1, 1), STATUS_OK);
  ASSERT_EQ(sim_run_until(s, 362.0), STATUS_OK);

  ASSERT_EQ(sim_move_reason_count(s), 1u);
  SimMoveReason mr;
  ASSERT_EQ(sim_move_reason(s, 0, &mr), STATUS_OK);
  ASSERT_APPROX(mr.time_min, 362.0, 1e-9);
  ASSERT_EQ(mr.bus, 1);
  ASSERT_EQ(mr.from_route, 0);
  ASSERT_EQ(mr.to_route, 1);
  ASSERT_EQ(mr.entry_stop, 4);
  ASSERT_APPROX(mr.deadhead_s, 100.0, 1e-9);
  ASSERT_EQ(mr.astar_nodes, 0u);
  ASSERT_EQ(mr.kind, 1);
  ASSERT_EQ(mr.executed, 1);
  ASSERT_EQ(mr.cancelled, 0);

  SimStats st;
  ASSERT_EQ(sim_stats(s, &st), STATUS_OK);
  ASSERT_EQ(st.forced_dumps, 1u);

  SimBusInfo bi;
  ASSERT_EQ(sim_bus_info(s, 1, &bi), STATUS_OK);
  ASSERT_EQ(bi.state, SIM_BUS_DEADHEAD);

  sim_destroy(s);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/*
 * 7. ASTAR mode, DUMP on Fixture A:
 *    Bus 1 executes at stop 3 (node 3) at 21720s (362.0 min).
 *    Candidates on route 1 are stops 4..7 at distances 100, 200, 300, 400 s.
 *    Exact heuristic pops only path nodes: 2 + 3 + 4 + 5 = 14 nodes explored.
 *    Best entry is stop 4 with deadhead_s = 100, deadhead_s_total = 100.
 */
static void test_move_reason_astar_dump(void) {
  TEST_START("test_move_reason_astar_dump");

  DemandStop stops[8];
  Graph *g = NULL;
  NetworkModel *net = NULL;
  SimConfig c;
  setup_fixture_a(&g, &net, stops, &c);
  ASSERT_NOT_NULL(g);
  ASSERT_NOT_NULL(net);

  c.reassign_mode = SIM_REASSIGN_DUMP;
  c.deadhead_mode = SIM_DEADHEAD_ASTAR;

  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(s, 2, 21600.0, 1, 3), STATUS_OK);
  ASSERT_EQ(sim_run_until(s, 360.0), STATUS_OK);
  ASSERT_EQ(sim_request_move(s, 1, 1), STATUS_OK);
  ASSERT_EQ(sim_run_until(s, 362.0), STATUS_OK);

  ASSERT_EQ(sim_move_reason_count(s), 1u);
  SimMoveReason mr;
  ASSERT_EQ(sim_move_reason(s, 0, &mr), STATUS_OK);
  ASSERT_APPROX(mr.time_min, 362.0, 1e-9);
  ASSERT_EQ(mr.bus, 1);
  ASSERT_EQ(mr.from_route, 0);
  ASSERT_EQ(mr.to_route, 1);
  ASSERT_EQ(mr.entry_stop, 4);
  ASSERT_APPROX(mr.deadhead_s, 100.0, 1e-9);
  ASSERT_EQ(mr.astar_nodes, 14u);
  ASSERT_EQ(mr.kind, 1);
  ASSERT_EQ(mr.executed, 1);
  ASSERT_EQ(mr.cancelled, 0);

  SimStats st;
  ASSERT_EQ(sim_stats(s, &st), STATUS_OK);
  ASSERT_APPROX(st.deadhead_s_total, 100.0, 1e-9);

  sim_destroy(s);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/*
 * 8. CANCEL in ASTAR mode vs stale execution in MATRIX mode:
 *    Block both directed edges between node 3 and node 4 before sim_request_move.
 *    ASTAR at 21720s: 4 searches each reach only {3,2,1,0} => 4 * 4 = 16 nodes explored;
 *    move cancelled (executed 0, cancelled 1, entry_stop -1, deadhead_s 0);
 *    bus remains RUNNING on route 0 with load 1, forced_dumps 0, moves_applied 0.
 *    MATRIX with the same blocks executes the stale move (DEADHEAD, forced_dumps 1, moves_applied 1).
 */
static void test_move_reason_astar_cancel_vs_matrix(void) {
  TEST_START("test_move_reason_astar_cancel_vs_matrix");

  DemandStop stops[8];
  Graph *g = NULL;
  NetworkModel *net = NULL;
  SimConfig c;
  setup_fixture_a(&g, &net, stops, &c);
  ASSERT_NOT_NULL(g);
  ASSERT_NOT_NULL(net);

  c.reassign_mode = SIM_REASSIGN_DUMP;
  c.deadhead_mode = SIM_DEADHEAD_ASTAR;

  Sim *sa = NULL;
  ASSERT_EQ(sim_create(net, &c, &sa), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(sa, 2, 21600.0, 1, 3), STATUS_OK);
  ASSERT_EQ(sim_run_until(sa, 360.0), STATUS_OK);
  block_edges_between(g, 3, 4);
  ASSERT_EQ(sim_request_move(sa, 1, 1), STATUS_OK);
  ASSERT_EQ(sim_run_until(sa, 362.0), STATUS_OK);

  ASSERT_EQ(sim_move_reason_count(sa), 1u);
  SimMoveReason mra;
  ASSERT_EQ(sim_move_reason(sa, 0, &mra), STATUS_OK);
  ASSERT_APPROX(mra.time_min, 362.0, 1e-9);
  ASSERT_EQ(mra.bus, 1);
  ASSERT_EQ(mra.from_route, 0);
  ASSERT_EQ(mra.to_route, 1);
  ASSERT_EQ(mra.entry_stop, -1);
  ASSERT_APPROX(mra.deadhead_s, 0.0, 1e-9);
  ASSERT_EQ(mra.astar_nodes, 16u);
  ASSERT_EQ(mra.kind, 1);
  ASSERT_EQ(mra.executed, 0);
  ASSERT_EQ(mra.cancelled, 1);

  SimBusInfo bia;
  ASSERT_EQ(sim_bus_info(sa, 1, &bia), STATUS_OK);
  ASSERT_EQ(bia.state, SIM_BUS_RUNNING);
  ASSERT_EQ(bia.route, 0);
  ASSERT_EQ(bia.load, 1);

  SimStats sta;
  ASSERT_EQ(sim_stats(sa, &sta), STATUS_OK);
  ASSERT_EQ(sta.forced_dumps, 0u);
  ASSERT_EQ(sta.moves_applied, 0u);
  sim_destroy(sa);

  /* MATRIX mode with the same blocks executes the stale move */
  c.deadhead_mode = SIM_DEADHEAD_MATRIX;
  Sim *sm = NULL;
  ASSERT_EQ(sim_create(net, &c, &sm), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(sm, 2, 21600.0, 1, 3), STATUS_OK);
  ASSERT_EQ(sim_run_until(sm, 360.0), STATUS_OK);
  ASSERT_EQ(sim_request_move(sm, 1, 1), STATUS_OK);
  ASSERT_EQ(sim_run_until(sm, 362.0), STATUS_OK);

  ASSERT_EQ(sim_move_reason_count(sm), 1u);
  SimMoveReason mrm;
  ASSERT_EQ(sim_move_reason(sm, 0, &mrm), STATUS_OK);
  ASSERT_EQ(mrm.executed, 1);
  ASSERT_EQ(mrm.cancelled, 0);
  ASSERT_EQ(mrm.astar_nodes, 0u);

  SimBusInfo bim;
  ASSERT_EQ(sim_bus_info(sm, 1, &bim), STATUS_OK);
  ASSERT_EQ(bim.state, SIM_BUS_DEADHEAD);

  SimStats stm;
  ASSERT_EQ(sim_stats(sm, &stm), STATUS_OK);
  ASSERT_EQ(stm.forced_dumps, 1u);
  ASSERT_EQ(stm.moves_applied, 1u);
  sim_destroy(sm);

  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/*
 * 9. DRAIN, ASTAR on Fixture A:
 *    Passenger rides 3 stops from stop 2 -> pos (2+3)%4 = 1 (stop 1).
 *    Bus 1 schedule: 21600->21620 (stop 2), 21720->21740 (stop 3), 22040->22060 (stop 0),
 *    22160 (stop 1): passenger alights, load = 0, move executes!
 *    Searches from node 1 to nodes 4, 5, 6, 7 pop 4 + 5 + 6 + 7 = 22 nodes;
 *    entry_stop = 4, deadhead_s = 300, forced_dumps = 0.
 */
static void test_move_reason_astar_drain(void) {
  TEST_START("test_move_reason_astar_drain");

  DemandStop stops[8];
  Graph *g = NULL;
  NetworkModel *net = NULL;
  SimConfig c;
  setup_fixture_a(&g, &net, stops, &c);
  ASSERT_NOT_NULL(g);
  ASSERT_NOT_NULL(net);

  c.reassign_mode = SIM_REASSIGN_DRAIN;
  c.deadhead_mode = SIM_DEADHEAD_ASTAR;

  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(s, 2, 21600.0, 1, 3), STATUS_OK);
  ASSERT_EQ(sim_run_until(s, 360.0), STATUS_OK);
  ASSERT_EQ(sim_request_move(s, 1, 1), STATUS_OK);
  ASSERT_EQ(sim_run_until(s, 370.0), STATUS_OK);

  ASSERT_EQ(sim_move_reason_count(s), 1u);
  SimMoveReason mr;
  ASSERT_EQ(sim_move_reason(s, 0, &mr), STATUS_OK);
  ASSERT_APPROX(mr.time_min, 22160.0 / 60.0, 1e-6);
  ASSERT_EQ(mr.bus, 1);
  ASSERT_EQ(mr.from_route, 0);
  ASSERT_EQ(mr.to_route, 1);
  ASSERT_EQ(mr.entry_stop, 4);
  ASSERT_APPROX(mr.deadhead_s, 300.0, 1e-9);
  ASSERT_EQ(mr.astar_nodes, 22u);
  ASSERT_EQ(mr.kind, 1);
  ASSERT_EQ(mr.executed, 1);
  ASSERT_EQ(mr.cancelled, 0);

  SimStats st;
  ASSERT_EQ(sim_stats(s, &st), STATUS_OK);
  ASSERT_EQ(st.forced_dumps, 0u);

  sim_destroy(s);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/*
 * 10. Controller move reasons on Fixture B:
 *     GREEDY_QUEUE with ASTAR, DUMP: 400 pax at stop 5 (t0 = 28800) shifts [4,2] -> [2,4]
 *     (2 controller moves). After run_until(520.0), 2 records with kind 0, 0->1,
 *     executed 1, cancelled 0, entry_stop in {4..7}, astar_nodes > 0, counts [2,4].
 *     GREEDY_MARGINAL makes no move and leaves 0 records.
 */
static void test_move_reason_controller_queue_vs_marginal(void) {
  TEST_START("test_move_reason_controller_queue_vs_marginal");

  DemandStop stops[8];
  Graph *g = NULL;
  NetworkModel *net = NULL;
  double d0 = 0.0, d1 = 0.0;
  get_two_route_demand_fixture(&g, &net, stops, &d0, &d1);
  ASSERT_NOT_NULL(g);
  ASSERT_NOT_NULL(net);

  SimConfig c;
  get_scripted_config(&c);
  c.n_buses = 6;
  c.start_min = 480.0;
  c.end_min = 600.0;
  c.predictor = NULL;
  c.reassign_mode = SIM_REASSIGN_DUMP;
  c.deadhead_mode = SIM_DEADHEAD_ASTAR;
  /* Observe only the decision forced at 480. The next periodic one is at 540. */
  c.realloc_interval_min = 60.0;
  c.policy = SIM_POLICY_GREEDY_QUEUE;

  Sim *sq = NULL;
  ASSERT_EQ(sim_create(net, &c, &sq), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(sq, 5, 28800.0, 400, 1), STATUS_OK);
  size_t moves = 0;
  ASSERT_EQ(sim_force_decision(sq, &moves), STATUS_OK);
  ASSERT_EQ(moves, 2u);
  ASSERT_EQ(sim_run_until(sq, 520.0), STATUS_OK);

  ASSERT_EQ(sim_move_reason_count(sq), 2u);
  for (size_t i = 0; i < 2; i++) {
    SimMoveReason mr;
    ASSERT_EQ(sim_move_reason(sq, i, &mr), STATUS_OK);
    ASSERT_EQ(mr.kind, 0);
    ASSERT_EQ(mr.from_route, 0);
    ASSERT_EQ(mr.to_route, 1);
    ASSERT_EQ(mr.executed, 1);
    ASSERT_EQ(mr.cancelled, 0);
    ASSERT_TRUE(mr.entry_stop >= 4 && mr.entry_stop <= 7);
    ASSERT_TRUE(mr.astar_nodes > 0u);
  }
  ASSERT_EQ(sim_route_bus_count(sq, 0), 2u);
  ASSERT_EQ(sim_route_bus_count(sq, 1), 4u);
  sim_destroy(sq);

  c.policy = SIM_POLICY_GREEDY_MARGINAL;
  Sim *sm = NULL;
  ASSERT_EQ(sim_create(net, &c, &sm), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(sm, 5, 28800.0, 400, 1), STATUS_OK);
  ASSERT_EQ(sim_force_decision(sm, &moves), STATUS_OK);
  ASSERT_EQ(moves, 0u);
  ASSERT_EQ(sim_run_until(sm, 520.0), STATUS_OK);
  ASSERT_EQ(sim_move_reason_count(sm), 0u);
  sim_destroy(sm);

  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/* 10b. Four route-1 buses have enough seats to clear 400 riders well
 * before minute 539. Without the backlog the next decision should restore
 * the optimum for the current hour using the unaugmented forecast. */
static void test_controller_returns_buses_after_queue_clears(void) {
  TEST_START("test_controller_returns_buses_after_queue_clears");
  DemandStop stops[8];
  Graph *g = NULL;
  NetworkModel *net = NULL;
  get_two_route_demand_fixture(&g, &net, stops, NULL, NULL);
  ASSERT_NOT_NULL(g);
  ASSERT_NOT_NULL(net);
  SimConfig c;
  get_scripted_config(&c);
  c.policy = SIM_POLICY_GREEDY_QUEUE;
  c.deadhead_mode = SIM_DEADHEAD_ASTAR;
  c.reassign_mode = SIM_REASSIGN_DUMP;
  c.realloc_interval_min = 60.0;
  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(s, 5, 28800.0, 400, 1), STATUS_OK);
  size_t moves = 0;
  ASSERT_EQ(sim_force_decision(s, &moves), STATUS_OK);
  ASSERT_EQ(moves, 2u);
  ASSERT_EQ(sim_run_until(s, 539.0), STATUS_OK);
  ASSERT_EQ(sim_queue_length(s, 5), 0);
  ASSERT_EQ(sim_move_reason_count(s), 2u);
  ASSERT_EQ(sim_run_until(s, 545.0), STATUS_OK);
  SimDecisionInfo info;
  int before[2], target[2];
  double demand[2];
  ASSERT_EQ(sim_last_decision(s, 2, demand, NULL, before, target, &info), STATUS_OK);
  /* At hour 9 (midpoint 9.5), four office stops yield D0 ~196.7 and
   * four residential stops D1 ~18.8. With equal 680-second cycles,
   * the fourth marginal addition to route 0 (6688) still beats route
   * 1's first (6379). Enumerate all feasible splits with exact demands;
   * ascending c0 and strict improvement break ties toward smaller c0. */
  double forecast[2] = {0};
  for (size_t r = 0; r < 2; r++) {
    for (size_t k = 0; k < network_route_stop_count(net, r); k++) {
      int stop = network_route_stop(net, r, k);
      forecast[r] += demand_expected(stops[stop].type, stops[stop].scale,
                                     9, DAY_WEEKDAY, 0, 0);
    }
  }
  double best = INFINITY;
  int expected0 = 1;
  for (int c0 = 1; c0 < 6; c0++) {
    double cost = forecast[0] * 680 / (2 * c0)
                + forecast[1] * 680 / (2 * (6 - c0));
    if (cost < best) {
      expected0 = c0;
      best = cost;
    }
  }
  sim_destroy(s);
  network_destroy(net);
  graph_destroy(g);
  ASSERT_APPROX(info.time_min, 540.0, 1e-9);
  ASSERT_EQ(info.outcome, 0);
  ASSERT_EQ(before[0], 2);
  ASSERT_EQ(before[1], 4);
  ASSERT_EQ(target[0], expected0);
  ASSERT_EQ(target[1], 6 - expected0);
  ASSERT_EQ(info.moves, 3u);
  ASSERT_APPROX(demand[0], forecast[0], 1e-9);
  ASSERT_APPROX(demand[1], forecast[1], 1e-9);
  ASSERT_TRUE((info.proxy_cur - info.proxy_new) / info.proxy_cur > 0.02);
  TEST_PASS();
}

/*
 * 11. Anomaly dispatch move reasons (3B-2 test config):
 *     n_buses 3, n_reserve 1, depot_stop 5, anomaly detect+dispatch, {stop 1, 21660, 40, 1},
 *     run_until(375.0). Reserve bus dispatches from node 5 to route 0 (stops 3,2,1,0).
 *     entry_stop 3, deadhead_s 200, kind 2, from_route -1, to_route 0, executed 1;
 *     astar_nodes 0 in MATRIX mode and 3 + 4 + 5 + 6 = 18 in ASTAR mode.
 */
static void test_move_reason_anomaly_dispatch(void) {
  TEST_START("test_move_reason_anomaly_dispatch");

  DemandStop stops[8];
  Graph *g = build_line_graph_fixture(stops);
  ASSERT_NOT_NULL(g);
  for (int i = 0; i < 8; i++) {
    stops[i].type = STOP_RESIDENTIAL;
    stops[i].scale = 1.0;
  }
  NetworkModel *net = build_line_network(g, stops, 2);
  ASSERT_NOT_NULL(net);

  SimConfig c;
  get_scripted_config(&c);
  c.start_min = 360.0;
  c.end_min = 600.0;
  c.n_buses = 3;
  c.n_reserve = 1;
  c.depot_stop = 5;
  c.anomaly_detect = 1;
  c.anomaly_dispatch = 1;

  c.deadhead_mode = SIM_DEADHEAD_MATRIX;
  Sim *sm = NULL;
  ASSERT_EQ(sim_create(net, &c, &sm), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(sm, 1, 21660.0, 40, 1), STATUS_OK);
  ASSERT_EQ(sim_run_until(sm, 375.0), STATUS_OK);
  ASSERT_EQ(sim_move_reason_count(sm), 1u);
  SimMoveReason mrm;
  ASSERT_EQ(sim_move_reason(sm, 0, &mrm), STATUS_OK);
  ASSERT_EQ(mrm.kind, 2);
  ASSERT_EQ(mrm.from_route, -1);
  ASSERT_EQ(mrm.to_route, 0);
  ASSERT_EQ(mrm.entry_stop, 3);
  ASSERT_APPROX(mrm.deadhead_s, 200.0, 1e-9);
  ASSERT_EQ(mrm.executed, 1);
  ASSERT_EQ(mrm.cancelled, 0);
  ASSERT_EQ(mrm.astar_nodes, 0u);
  sim_destroy(sm);

  c.deadhead_mode = SIM_DEADHEAD_ASTAR;
  Sim *sa = NULL;
  ASSERT_EQ(sim_create(net, &c, &sa), STATUS_OK);
  ASSERT_EQ(sim_inject_arrivals(sa, 1, 21660.0, 40, 1), STATUS_OK);
  ASSERT_EQ(sim_run_until(sa, 375.0), STATUS_OK);
  ASSERT_EQ(sim_move_reason_count(sa), 1u);
  SimMoveReason mra;
  ASSERT_EQ(sim_move_reason(sa, 0, &mra), STATUS_OK);
  ASSERT_EQ(mra.kind, 2);
  ASSERT_EQ(mra.from_route, -1);
  ASSERT_EQ(mra.to_route, 0);
  ASSERT_EQ(mra.entry_stop, 3);
  ASSERT_APPROX(mra.deadhead_s, 200.0, 1e-9);
  ASSERT_EQ(mra.executed, 1);
  ASSERT_EQ(mra.cancelled, 0);
  ASSERT_EQ(mra.astar_nodes, 18u);
  sim_destroy(sa);

  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/*
 * 12. 256-entry ring buffer wraparound & mid-run destroy with pending move:
 *     n_buses 12, 360..1320, DUMP, MATRIX, arrivals off. Repeatedly request moves
 *     for every RUNNING bus with no pending move and advance 15 min until moves_applied >= 300.
 *     Ring keeps exactly 256 records in non-decreasing time_min order, all executed == 1.
 */
static void test_move_reason_ring_and_destroy(void) {
  TEST_START("test_move_reason_ring_and_destroy");

  DemandStop stops[8];
  Graph *g = build_line_graph_fixture(stops);
  ASSERT_NOT_NULL(g);
  NetworkModel *net = build_line_network(g, stops, 2);
  ASSERT_NOT_NULL(net);

  SimConfig c;
  get_scripted_config(&c);
  c.n_buses = 12;
  c.n_reserve = 0;
  c.start_min = 360.0;
  c.end_min = 1320.0;
  c.reassign_mode = SIM_REASSIGN_DUMP;
  c.deadhead_mode = SIM_DEADHEAD_MATRIX;
  c.arrivals_enabled = 0;

  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);

  SimStats st;
  memset(&st, 0, sizeof(st));
  for (double t = 375.0; t <= 1320.0 + 1e-6; t += 15.0) {
    for (size_t b = 0; b < 12; b++) {
      SimBusInfo bi;
      if (sim_bus_info(s, b, &bi) == STATUS_OK &&
          bi.state == SIM_BUS_RUNNING && bi.pending_route == -2) {
        int other = (bi.route == 0) ? 1 : 0;
        sim_request_move(s, (int)b, other);
      }
    }
    ASSERT_EQ(sim_run_until(s, t), STATUS_OK);
    ASSERT_EQ(sim_stats(s, &st), STATUS_OK);
    if (st.moves_applied >= 300u) break;
  }

  ASSERT_TRUE(st.moves_applied >= 300u);
  ASSERT_EQ(sim_move_reason_count(s), 256u);

  double prev_t = -1.0;
  for (size_t i = 0; i < 256; i++) {
    SimMoveReason mr;
    ASSERT_EQ(sim_move_reason(s, i, &mr), STATUS_OK);
    ASSERT_TRUE(mr.time_min >= prev_t - 1e-12);
    ASSERT_EQ(mr.executed, 1);
    prev_t = mr.time_min;
  }
  sim_destroy(s);

  /* Destroy mid-run with a pending move */
  Sim *smid = NULL;
  ASSERT_EQ(sim_create(net, &c, &smid), STATUS_OK);
  ASSERT_EQ(sim_run_until(smid, 360.0), STATUS_OK);
  ASSERT_EQ(sim_request_move(smid, 0, 1), STATUS_OK);
  sim_destroy(smid);

  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

/* 13. Defaults and error handling for deadhead mode and move reasons. */
static void test_deadhead_mode_defaults_and_errors(void) {
  TEST_START("test_deadhead_mode_defaults_and_errors");

  DemandStop stops[8];
  Graph *g = build_line_graph_fixture(stops);
  ASSERT_NOT_NULL(g);
  NetworkModel *net = build_line_network(g, stops, 2);
  ASSERT_NOT_NULL(net);

  SimConfig c;
  sim_config_default(&c);
  ASSERT_EQ(c.deadhead_mode, SIM_DEADHEAD_MATRIX);

  get_scripted_config(&c);
  c.start_min = 360.0;
  c.end_min = 600.0;
  c.n_buses = 3;
  c.deadhead_mode = 2;
  Sim *bad = NULL;
  ASSERT_EQ(sim_create(net, &c, &bad), STATUS_ERR_INVALID);
  c.deadhead_mode = -1;
  ASSERT_EQ(sim_create(net, &c, &bad), STATUS_ERR_INVALID);

  c.deadhead_mode = SIM_DEADHEAD_MATRIX;
  Sim *s = NULL;
  ASSERT_EQ(sim_create(net, &c, &s), STATUS_OK);

  ASSERT_EQ(sim_set_deadhead_mode(NULL, SIM_DEADHEAD_ASTAR), STATUS_ERR_NULL);
  ASSERT_EQ(sim_set_deadhead_mode(s, 2), STATUS_ERR_INVALID);
  ASSERT_EQ(sim_set_deadhead_mode(s, -1), STATUS_ERR_INVALID);
  ASSERT_EQ(sim_set_deadhead_mode(s, SIM_DEADHEAD_ASTAR), STATUS_OK);
  ASSERT_EQ(sim_set_deadhead_mode(s, SIM_DEADHEAD_MATRIX), STATUS_OK);

  ASSERT_EQ(sim_move_reason_count(NULL), 0u);
  ASSERT_EQ(sim_move_reason_count(s), 0u);

  SimMoveReason mr;
  ASSERT_EQ(sim_move_reason(NULL, 0, &mr), STATUS_ERR_NULL);
  ASSERT_EQ(sim_move_reason(s, 0, NULL), STATUS_ERR_NULL);
  ASSERT_EQ(sim_move_reason(s, 0, &mr), STATUS_ERR_INVALID);

  ASSERT_EQ(sim_run_until(s, 360.0), STATUS_OK);
  ASSERT_EQ(sim_request_move(s, 1, 1), STATUS_OK);
  ASSERT_EQ(sim_run_until(s, 362.0), STATUS_OK);
  ASSERT_EQ(sim_move_reason_count(s), 1u);
  ASSERT_EQ(sim_move_reason(s, 1, &mr), STATUS_ERR_INVALID);

  sim_destroy(s);
  network_destroy(net);
  graph_destroy(g);
  TEST_PASS();
}

int main(void) {
  RUN_TEST(test_old_behavior_demand_match);
  RUN_TEST(test_queue_policy_reacts_to_backlog);
  RUN_TEST(test_nowcast_in_sim_adapts_stop_multiplier);
  RUN_TEST(test_nowcast_anomaly_independence);
  RUN_TEST(test_nowcast_toggle_and_errors);
  RUN_TEST(test_move_reason_matrix_dump);
  RUN_TEST(test_move_reason_astar_dump);
  RUN_TEST(test_move_reason_astar_cancel_vs_matrix);
  RUN_TEST(test_move_reason_astar_drain);
  RUN_TEST(test_move_reason_controller_queue_vs_marginal);
  RUN_TEST(test_controller_returns_buses_after_queue_clears);
  RUN_TEST(test_move_reason_anomaly_dispatch);
  RUN_TEST(test_move_reason_ring_and_destroy);
  RUN_TEST(test_deadhead_mode_defaults_and_errors);
  return test_summary();
}
