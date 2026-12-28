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
    snprintf(name, sizeof(name), "Stop %d", i);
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
      stops_out[i].scale = 1.0;
      snprintf(stops_out[i].name, sizeof(stops_out[i].name), "Stop %d", i);
      stops_out[i].lat = lat;
      stops_out[i].lng = lng0 + (double)i * 0.001;
    }
  }
  return g;
}

static AppCtx *create_fixture_app(int n_buses) {
  DemandStop stops[8];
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
  scfg.start_min = 360.0;
  scfg.end_min = 1320.0;
  scfg.policy = SIM_POLICY_FIXED_EQUAL;
  scfg.initial_spacing = SIM_SPACING_BY_STOP;

  AppCtx *ctx = NULL;
  if (app_create_from_parts(g, net, stops, 8, &scfg, &ctx) != STATUS_OK) {
    network_destroy(net);
    graph_destroy(g);
    return NULL;
  }
  return ctx;
}

static AppCtx *ctx;
#define ITEM cJSON_GetObjectItemCaseSensitive
static double num(const cJSON *obj,const char *key) {
    const cJSON *v=ITEM(obj,key);
    return cJSON_IsNumber(v) ? v->valuedouble : NAN;
}
static cJSON *response(char *s) {
    cJSON *j=cJSON_Parse(s);
    free(s);
    TEST_ASSERT_NOT_NULL(j);
    return j;
}

static void controls(void) {
    char *s=NULL;
    TEST_ASSERT_EQ_INT(api_json_multiplier(ctx,"{\"all\":2}",&s),STATUS_OK);
    free(s);
    TEST_ASSERT_EQ_INT(api_json_multiplier(ctx,"{\"stop\":1,\"mult\":0}",&s),STATUS_OK);
    free(s);
    TEST_ASSERT_EQ_INT(api_json_multiplier(ctx,"{\"all\":11}",&s),STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(api_json_stops(ctx,&s),STATUS_OK);
    cJSON *j=response(s), *rows=ITEM(j,"stops");
    TEST_ASSERT(num(cJSON_GetArrayItem(rows,1),"multiplier")==0);
    TEST_ASSERT(num(cJSON_GetArrayItem(rows,0),"multiplier")==2);
    cJSON_Delete(j);
    TEST_ASSERT_EQ_INT(api_json_ride(ctx,"{\"pattern\":\"fixed\",\"fixed\":2}",&s),STATUS_OK);
    free(s);
    TEST_ASSERT_EQ_INT(api_json_ride(ctx,"{\"pattern\":\"fixed\"}",&s),STATUS_ERR_INVALID);
}

static void drill_endpoint(void) {
    char *s=NULL;
    TEST_ASSERT_EQ_INT(api_json_drill(ctx,"{\"stop\":1,\"count\":25,\"start_min\":360,"
        "\"capacity\":10,\"max_buses\":2,\"target_clear_min\":15,\"patterns\":[\"uniform\"]}",&s),STATUS_OK);
    cJSON *j=response(s), *p=cJSON_GetArrayItem(ITEM(j,"patterns"),0);
    cJSON *r1=cJSON_GetArrayItem(ITEM(p,"results"),0), *r2=cJSON_GetArrayItem(ITEM(p,"results"),1);
    TEST_ASSERT(num(p,"recommended_buses")==2);
    TEST_ASSERT(fabs(num(r1,"board_clear_min")-1480./60)<=0.1 && num(r1,"mean_wait_s")==664);
    TEST_ASSERT(fabs(num(r2,"board_clear_min")-800./60)<=0.1 && num(r2,"mean_wait_s")==392);
    TEST_ASSERT(num(r1,"max_wait_s")==1480 && num(r2,"max_wait_s")==800);
    TEST_ASSERT(num(r1,"full_bus_events")==2 && num(r2,"full_bus_events")==2);
    cJSON_Delete(j);
    TEST_ASSERT_EQ_INT(api_json_drill(ctx,"{\"stop\":1,\"count\":2,\"patterns\":[\"bad\"]}",&s),STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(api_json_drill(ctx,"{\"stop\":1,\"count\":0}",&s),STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(api_json_drill(ctx,"{\"stop\":1,\"count\":25,\"scope\":\"route\"}",&s),STATUS_OK);
    j=response(s);
    TEST_ASSERT(num(j,"crowd_total")==100);
    cJSON_Delete(j);
}

static void nearby(void) {
    char *s=NULL;
    double lat=12.9716, lng=77.5946+0.0035;
    TEST_ASSERT_EQ_INT(api_json_edges_near(ctx,lat,lng,5,&s),STATUS_ERR_INVALID);
    TEST_ASSERT_EQ_INT(api_json_edges_near(ctx,lat,lng,500,&s),STATUS_OK);
    cJSON *j=response(s), *rows=ITEM(j,"edges");
    TEST_ASSERT_EQ_INT(cJSON_GetArraySize(rows),5);
    double last=-1;
    for (int i=0;i<5;i++) {
        const cJSON *e=cJSON_GetArrayItem(rows,i);
        double d=graph_haversine_m(lat,lng,num(e,"lat"),num(e,"lng"));
        TEST_ASSERT(d>=last);
        last=d;
    }
    TEST_ASSERT(num(cJSON_GetArrayItem(rows,0),"edge")==6);
    cJSON_Delete(j);
}

static void flow_od_series(void) {
    Sim *sim=app_sim(ctx);
    char *s=NULL;
    TEST_ASSERT_EQ_INT(sim_inject_arrivals(sim,1,21610,2,2),STATUS_OK);
    TEST_ASSERT_EQ_INT(sim_run_until(sim,362),STATUS_OK);
    TEST_ASSERT_EQ_INT(api_json_flow(ctx,1,&s),STATUS_OK);
    cJSON *j=response(s), *dest=cJSON_GetArrayItem(ITEM(j,"destinations"),0);
    TEST_ASSERT(num(j,"boarded")==2 && num(dest,"stop")==3 && num(dest,"count")==2);
    cJSON_Delete(j);
    TEST_ASSERT_EQ_INT(api_json_od(ctx,0,&s),STATUS_OK);
    j=response(s);
    cJSON *row=cJSON_GetArrayItem(ITEM(j,"matrix"),1);
    TEST_ASSERT(cJSON_GetNumberValue(cJSON_GetArrayItem(row,3))==2);
    cJSON_Delete(j);
    TEST_ASSERT_EQ_INT(sim_run_until(sim,365),STATUS_OK);
    TEST_ASSERT_EQ_INT(api_json_flow(ctx,3,&s),STATUS_OK);
    j=response(s); TEST_ASSERT(num(j,"alighted")==0); cJSON_Delete(j);
    TEST_ASSERT_EQ_INT(sim_run_until(sim,366),STATUS_OK);
    TEST_ASSERT_EQ_INT(api_json_flow(ctx,3,&s),STATUS_OK);
    j=response(s); TEST_ASSERT(num(j,"alighted")==2); cJSON_Delete(j);
    TEST_ASSERT_EQ_INT(sim_run_until(sim,376),STATUS_OK);
    TEST_ASSERT_EQ_INT(api_json_series(ctx,&s),STATUS_OK);
    j=response(s);
    row=cJSON_GetArrayItem(ITEM(j,"points"),0);
    TEST_ASSERT(num(row,"t_min")==375 && num(row,"boarded")==2 && num(row,"arrived")==2);
    row=cJSON_GetArrayItem(ITEM(cJSON_GetArrayItem(ITEM(j,"routes"),0),"points"),0);
    TEST_ASSERT(num(row,"mean_wait_s")==110);
    cJSON_Delete(j);
}

static void line_blocks(void) {
    ApiBlockTable table={0};
    char *s=NULL;
    TEST_ASSERT_EQ_INT(api_json_block_action(ctx,&table,0,"{\"edge\":0,\"reason\":\"flood\","
        "\"text\":\"Line closure\",\"duration_min\":16}",&s),STATUS_OK);
    cJSON *j=response(s), *row=cJSON_GetArrayItem(ITEM(j,"impact"),0);
    /* At 376 the next boundary is 390. 390+16 rounds up to 420.
       Removing 0->1 disconnects the two ends of leg 0 on the line. */
    TEST_ASSERT(num(j,"scheduled_min")==390 && num(j,"until_min")==420);
    TEST_ASSERT(num(row,"old_time_s")==100 && cJSON_IsFalse(ITEM(row,"found")));
    TEST_ASSERT(num(row,"nodes_explored")>0);
    cJSON_Delete(j);
    const Edge *edge=graph_edge(app_graph(ctx),0);
    TEST_ASSERT(!edge->blocked);
    TEST_ASSERT_EQ_INT(sim_run_until(app_sim(ctx),390),STATUS_OK);
    TEST_ASSERT(edge->blocked);
    TEST_ASSERT_EQ_INT(api_json_blocks(ctx,&table,&s),STATUS_OK);
    j=response(s); row=cJSON_GetArrayItem(ITEM(j,"blocks"),0);
    TEST_ASSERT(!strcmp(cJSON_GetStringValue(ITEM(row,"status")),"active"));
    cJSON_Delete(j);
    TEST_ASSERT_EQ_INT(sim_run_until(app_sim(ctx),419),STATUS_OK);
    TEST_ASSERT(edge->blocked);
    TEST_ASSERT_EQ_INT(sim_run_until(app_sim(ctx),420),STATUS_OK);
    TEST_ASSERT(!edge->blocked);
    TEST_ASSERT_EQ_INT(api_json_blocks(ctx,&table,&s),STATUS_OK);
    j=response(s); TEST_ASSERT_EQ_INT(cJSON_GetArraySize(ITEM(j,"blocks")),0); cJSON_Delete(j);
    api_blocks_reset(&table);
}

static void grid_detour(void) {
    Graph *g=NULL;
    TEST_ASSERT_EQ_INT(graph_build_synthetic_grid(&g,12,12,12.97,77.59,100,42),STATUS_OK);
    DemandStop stops[2]={0};
    for (int i=0;i<2;i++) {
        const GraphNode *node=graph_node(g,i);
        stops[i].node=i;
        stops[i].lat=node->lat;
        stops[i].lng=node->lng;
        stops[i].scale=1;
    }
    NetworkConfig nc; network_config_default(&nc); nc.n_routes=1;
    NetworkModel *net=NULL;
    TEST_ASSERT_EQ_INT(network_build(g,stops,2,&nc,&net),STATUS_OK);
    AppCtx *grid=NULL;
    TEST_ASSERT_EQ_INT(app_create_from_parts(g,net,stops,2,NULL,&grid),STATUS_OK);
    int edge=network_leg_path(net,0,0)->edges[0];
    char request[96], *s=NULL;
    snprintf(request,sizeof(request),"{\"edge\":%d,\"reason\":\"construction\"}",edge);
    ApiBlockTable table={0};
    TEST_ASSERT_EQ_INT(api_json_block_action(grid,&table,0,request,&s),STATUS_OK);
    cJSON *j=response(s), *row=cJSON_GetArrayItem(ITEM(j,"impact"),0);
    TEST_ASSERT(cJSON_IsTrue(ITEM(row,"found")) && num(row,"new_time_s")>=num(row,"old_time_s"));
    TEST_ASSERT(!graph_edge(g,edge)->blocked);
    cJSON_Delete(j);
    TEST_ASSERT_EQ_INT(api_json_block_action(grid,&table,1,"{\"block_id\":1}",&s),STATUS_OK);
    free(s);
    api_blocks_reset(&table);
    app_destroy(grid);
}

int main(void) {
    ctx=create_fixture_app(2);
    if (!ctx) return 1;
    RUN_TEST(controls);
    RUN_TEST(drill_endpoint);
    RUN_TEST(nearby);
    RUN_TEST(flow_od_series);
    RUN_TEST(line_blocks);
    RUN_TEST(grid_detour);
    app_destroy(ctx);
    return test_summary();
}
