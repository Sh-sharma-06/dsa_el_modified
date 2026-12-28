#include "drill.h"
#include <string.h>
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

static NetworkModel *net;
static Graph *graph;
static DrillConfig cfg;
static const DrillInject one = {1,25};

static void single_stop(void) {
    DrillResult r[2];
    TEST_ASSERT_EQ_INT(drill_sweep(net,&cfg,&one,1,1,2,r),STATUS_OK);
    /* 680 s cycle. Loads 10,10,5 at 120,800,1480 s; the second bus
       inserts a visit at 460 s, bringing the final boarding forward to 800. */
    TEST_ASSERT(r[0].cleared && r[1].cleared);
    TEST_ASSERT(fabs(r[0].board_clear_min-1480./60) <= cfg.step_min);
    TEST_ASSERT(fabs(r[1].board_clear_min-800./60) <= cfg.step_min);
    TEST_ASSERT(r[0].mean_wait_s == 664 && r[0].max_wait_s == 1480);
    TEST_ASSERT(r[1].mean_wait_s == 392 && r[1].max_wait_s == 800);
    TEST_ASSERT(r[0].full_bus_events == 2 && r[1].full_bus_events == 2);
    TEST_ASSERT_EQ_INT(drill_recommend(r,2,15),2);
    TEST_ASSERT_EQ_INT(drill_recommend(r,2,25),1);
    TEST_ASSERT_EQ_INT(drill_recommend(r,2,10),-1);
}

static void fixed_rides(void) {
    DrillConfig c = cfg;
    c.capacity = 5;
    c.ride_pattern = SIM_RIDE_FIXED;
    const DrillInject two[] = {{0,5},{1,5}};
    for (int ride=1; ride<=3; ride+=2) {
        c.ride_fixed = ride;
        size_t alight[8];
        DrillResult r;
        TEST_ASSERT_EQ_INT(drill_run(net,&c,two,2,1,&r,alight),STATUS_OK);
        /* Destinations wrap modulo four. Short riders vacate all five
           seats at t=120; long riders force the second group to wait until 800. */
        for (size_t i=0; i<8; i++)
            TEST_ASSERT_EQ_INT(alight[i],(i==(size_t)ride || i==(size_t)((1+ride)%4)) ? 5 : 0);
        TEST_ASSERT(r.cleared && r.alighted==10 && r.boarded==10);
        TEST_ASSERT(fabs(r.board_clear_min-(ride==1 ? 2 : 800./60)) <= c.step_min);
        TEST_ASSERT(r.mean_wait_s==(ride==1 ? 60 : 400));
        TEST_ASSERT_EQ_INT(r.full_bus_events,ride==1 ? 0 : 1);
    }
}

static void purity(void) {
    DrillResult sweep[3], repeat;
    graph_set_traffic_factor(graph,12,1.5);
    graph_set_blocked(graph,13,1);
    size_t history = rm_history_size(network_route_manager(net));
    TEST_ASSERT_EQ_INT(drill_sweep(net,&cfg,&one,1,1,3,sweep),STATUS_OK);
    for (int i=0; i<3; i++) {
        TEST_ASSERT_EQ_INT(drill_run(net,&cfg,&one,1,i+1,&repeat,NULL),STATUS_OK);
        TEST_ASSERT(memcmp(&repeat,&sweep[i],sizeof(repeat))==0);
        if (i) TEST_ASSERT(sweep[i].board_clear_min <= sweep[i-1].board_clear_min);
    }
    for (int e=0;e<14;e++) {
        TEST_ASSERT(graph_edge(graph,e)->traffic_factor==(e==12 ? 1.5 : 1));
        TEST_ASSERT_EQ_INT(graph_edge(graph,e)->blocked,e==13);
    }
    TEST_ASSERT_EQ_INT(rm_history_size(network_route_manager(net)),history);
}

static void errors(void) {
    DrillConfig c = cfg;
    DrillResult r;
    TEST_ASSERT_EQ_INT(drill_run(NULL,&c,&one,1,1,&r,NULL),STATUS_ERR_NULL);
    TEST_ASSERT_EQ_INT(drill_sweep(net,&c,&one,1,1,21,&r),STATUS_ERR_INVALID);
    const DrillInject bad[]={{8,1},{1,0},{1,5001}};
    for(size_t i=0;i<3;i++)
        TEST_ASSERT_EQ_INT(drill_run(net,&c,&bad[i],1,1,&r,NULL),STATUS_ERR_INVALID);
    c.start_min=361;
    TEST_ASSERT_EQ_INT(drill_run(net,&c,&one,1,1,&r,NULL),STATUS_ERR_INVALID);
    c=cfg; c.horizon_min=0;
    TEST_ASSERT_EQ_INT(drill_run(net,&c,&one,1,1,&r,NULL),STATUS_ERR_INVALID);
    c=cfg; c.ride_pattern=77;
    TEST_ASSERT_EQ_INT(drill_run(net,&c,&one,1,1,&r,NULL),STATUS_ERR_INVALID);
    c=cfg; c.horizon_min=15;
    TEST_ASSERT_EQ_INT(drill_run(net,&c,&one,1,1,&r,NULL),STATUS_OK);
    TEST_ASSERT(!r.cleared && r.board_clear_min==-1 && r.delivered_min==-1);
}
int main(void) {
    DemandStop stops[8]={0};
    graph=build_line_graph_fixture(stops);
    net=build_line_network(graph,stops,2);
    if (!net) return 1;
    drill_config_default(&cfg);
    cfg.start_min=360; cfg.step_min=0.05; cfg.per_pax_s=0; cfg.capacity=10;
    RUN_TEST(single_stop);
    RUN_TEST(fixed_rides);
    RUN_TEST(purity);
    RUN_TEST(errors);
    network_destroy(net);
    graph_destroy(graph);
    return test_summary();
}
