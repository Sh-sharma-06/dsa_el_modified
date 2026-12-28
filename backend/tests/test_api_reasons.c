#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __has_include
#  if __has_include(<cjson/cJSON.h>)
#    include <cjson/cJSON.h>
#  else
#    include <cJSON.h>
#  endif
#else
#  include <cjson/cJSON.h>
#endif

#include "api_app.h"
#include "api_json.h"

#include "test_util.h"
static Graph *build_line_graph_fixture(DemandStop stops_out[8]) {
  Graph *g = graph_create();
  if (!g) return NULL;

  double lat = 12.9716;
  double lng0 = 77.5946;

  for (int i = 0; i < 8; i++) {
    char name[32];
    snprintf(name, sizeof(name), "S%d", i);
    graph_add_node(g, (int64_t)(1000 + i), lat, lng0 + (double)i * 0.001, name, 1);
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
      stops_out[i].node = (int)i;
      stops_out[i].osm_id = (int64_t)(1000 + i);
      stops_out[i].type = (i < 4) ? STOP_OFFICE : STOP_RESIDENTIAL;
      stops_out[i].scale = i < 4 ? 1.8 : 0.6;
      snprintf(stops_out[i].name, sizeof(stops_out[i].name), "S%d", i);
      stops_out[i].lat = lat;
      stops_out[i].lng = lng0 + (double)i * 0.001;
    }
  }
  return g;
}

static AppCtx *create_fixture_app(int n_buses) {
  DemandStop stops[8] = {0};
  Graph *g = build_line_graph_fixture(stops);
  if (!g) return NULL;

  NetworkConfig ncfg;
  network_config_default(&ncfg);
  ncfg.n_routes = 2;
  ncfg.dwell_s_per_stop = 20.0;
  ncfg.build_matrix = 1;
  NetworkModel *net = NULL;
  if (network_build(g, stops, 8, &ncfg, &net) != STATUS_OK) {
    graph_destroy(g);
    return NULL;
  }

  SimConfig scfg;
  sim_config_default(&scfg);
  scfg.arrivals_enabled = 0;
  scfg.dwell_s = 20.0;
  scfg.per_pax_s = 0.0;
  scfg.travel_noise = 0.0;
  scfg.bus_capacity = 100;
  scfg.n_buses = n_buses;
  scfg.n_reserve = 0;
  scfg.apply_traffic = 0;
  scfg.anomaly_detect = 1;
  scfg.warmup_min = 0.0;
  scfg.slice_min = 15.0;
  scfg.start_min = n_buses == 6 ? 480.0 : 360.0;
  scfg.end_min = 1320.0;
  scfg.policy = n_buses == 6 ? SIM_POLICY_GREEDY_MARGINAL : SIM_POLICY_FIXED_EQUAL;
  scfg.reassign_mode = SIM_REASSIGN_DUMP;
  scfg.initial_spacing = SIM_SPACING_BY_STOP;

  AppCtx *ctx = NULL;
  if (app_create_from_parts(g, net, stops, 8, &scfg, &ctx) != STATUS_OK) {
    network_destroy(net);
    graph_destroy(g);
    return NULL;
  }
  return ctx;
}


#define ITEM cJSON_GetObjectItemCaseSensitive
static double number(const cJSON *obj, const char *key) {
    return cJSON_GetNumberValue(ITEM(obj, key));
}
static int string_is(const cJSON *obj, const char *key, const char *expected) {
    const char *value = cJSON_GetStringValue(ITEM(obj, key));
    return value && !strcmp(value, expected);
}
static cJSON *read_response(char **text) {
    cJSON *root = *text ? cJSON_Parse(*text) : NULL;
    free(*text);
    *text = NULL;
    TEST_ASSERT_NOT_NULL(root);
    return root;
}

static void decision_and_allocation(void) {
    AppCtx *app = create_fixture_app(6);
    TEST_ASSERT_NOT_NULL(app);
    if (!app) return;
    char *text = NULL;
    TEST_ASSERT_EQ_INT(api_json_decision(app, &text), STATUS_OK);
    cJSON *root = read_response(&text);
    TEST_ASSERT(cJSON_IsFalse(ITEM(root, "available")));
    cJSON_Delete(root);
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(app_sim(app), 5, 28800, 400, 1), STATUS_OK);
    TEST_ASSERT_EQ_INT(api_json_handle_allocate(app, "{\"policy\":\"greedy_queue\",\"force\":true}", &text), STATUS_OK);
    free(text);
    TEST_ASSERT_EQ_INT(api_json_decision(app, &text), STATUS_OK);
    root = read_response(&text);
    TEST_ASSERT(cJSON_IsTrue(ITEM(root, "available")));
    TEST_ASSERT(string_is(root, "outcome", "applied"));
    TEST_ASSERT(number(root, "moves") == 2);
    TEST_ASSERT(number(root, "improvement") > 0.02);
    cJSON *routes = ITEM(root, "routes");
    cJSON *r0 = cJSON_GetArrayItem(routes, 0), *r1 = cJSON_GetArrayItem(routes, 1);
    TEST_ASSERT(number(r0, "target") == 2 && number(r1, "target") == 4);
    TEST_ASSERT(number(r0, "buses_before") == 4 && number(r1, "buses_before") == 2);
    /* Four identical residential stops at 08:00 plus twice the queue of 400. */
    double d1 = 4 * demand_expected(STOP_RESIDENTIAL, 0.6, 8, DAY_WEEKDAY, 0, 0);
    TEST_ASSERT(fabs(number(r1, "demand") - (d1 + 800)) < 1e-8);
    cJSON_Delete(root);
    TEST_ASSERT_EQ_INT(api_http_status_from_error(api_json_handle_allocate(app, "{\"policy\":\"other\"}", &text), NULL), 400);
    app_destroy(app);
}

static void live_move(void) {
    AppCtx *app = create_fixture_app(3);
    TEST_ASSERT_NOT_NULL(app);
    if (!app) return;
    char *text = NULL;
    TEST_ASSERT_EQ_INT(api_json_sim_config(app, "{\"deadhead\":\"astar\"}", &text), STATUS_OK);
    free(text);
    Sim *s = app_sim(app);
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(s, 2, 21600, 1, 3), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 360), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_request_move(s, 1, 1), STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(s, 362), STATUS_OK);
    TEST_ASSERT_EQ_INT(api_json_moves(app, 50, &text), STATUS_OK);
    cJSON *root = read_response(&text);
    cJSON *moves = ITEM(root, "moves");
    TEST_ASSERT_EQ_INT(cJSON_GetArraySize(moves), 1);
    cJSON *move = cJSON_GetArrayItem(moves, 0);
    TEST_ASSERT(string_is(move, "entry_stop_name", "S4"));
    TEST_ASSERT(string_is(move, "kind", "manual"));
    /* Path lengths in nodes from S3 to each of S4..S7 are 2, 3, 4, 5. */
    TEST_ASSERT(number(move, "astar_nodes") == 14);
    cJSON_Delete(root);
    TEST_ASSERT_EQ_INT(api_http_status_from_error(api_json_moves(app, 0, &text), NULL), 400);
    TEST_ASSERT_EQ_INT(api_http_status_from_error(api_json_moves(app, 300, &text), NULL), 400);
    app_destroy(app);
}

static void settings_and_reset(void) {
    AppCtx *app = create_fixture_app(3);
    TEST_ASSERT_NOT_NULL(app);
    if (!app) return;
    char *text = NULL;
    TEST_ASSERT_EQ_INT(api_json_nowcast(app, &text), STATUS_OK);
    cJSON *root = read_response(&text);
    TEST_ASSERT(cJSON_IsFalse(ITEM(root, "enabled")));
    TEST_ASSERT_EQ_INT(cJSON_GetArraySize(ITEM(root, "stops")), 0);
    cJSON_Delete(root);
    TEST_ASSERT_EQ_INT(api_json_sim_config(app, "{\"nowcast\":true,\"deadhead\":\"astar\"}", &text), STATUS_OK);
    free(text);
    TEST_ASSERT_EQ_INT(api_json_sim_config(app, "{\"nowcast\":false,\"deadhead\":\"bad\"}", &text), STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(api_json_sim_config(app, "{\"nowcast\":1}", &text), STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(app_sim_control(app, "reset", 0, 0), STATUS_OK);
    TEST_ASSERT_EQ_INT(api_json_config(app, &text), STATUS_OK);
    root = read_response(&text);
    TEST_ASSERT(cJSON_IsTrue(ITEM(root, "nowcast")));
    TEST_ASSERT(string_is(root, "deadhead", "astar"));
    cJSON_Delete(root);
    TEST_ASSERT_EQ_INT(api_json_nowcast(app, &text), STATUS_OK);
    root = read_response(&text);
    TEST_ASSERT(cJSON_IsTrue(ITEM(root, "enabled")));
    cJSON *stops = ITEM(root, "stops");
    TEST_ASSERT_EQ_INT(cJSON_GetArraySize(stops), 8);
    for (int i = 0; i < 8; i++)
        TEST_ASSERT(number(cJSON_GetArrayItem(stops, i), "multiplier") == 1.0);
    cJSON_Delete(root);
    TEST_ASSERT_EQ_INT(api_json_sim_config(app, "{\"nowcast\":false}", &text), STATUS_OK);
    root = read_response(&text);
    TEST_ASSERT(cJSON_IsFalse(ITEM(root, "nowcast")) && string_is(root, "deadhead", "astar"));
    cJSON_Delete(root);
    app_destroy(app);
}

int main(void) {
    RUN_TEST(decision_and_allocation);
    RUN_TEST(live_move);
    RUN_TEST(settings_and_reset);
    return test_summary();
}
