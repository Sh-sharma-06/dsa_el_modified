#include "api_json.h"
#include "planner.h"
#include "traffic_client.h"
#include <curl/curl.h>
#include "drill.h"
#include <float.h>
#include <limits.h>

#include <ctype.h>
#include <errno.h>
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

static const char *bus_state_str(SimBusState st) {
    switch (st) {
        case SIM_BUS_RUNNING:  return "running";
        case SIM_BUS_DEADHEAD: return "deadhead";
        case SIM_BUS_RESERVE:  return "reserve";
        case SIM_BUS_BROKEN:   return "broken";
        default:               return "unknown";
    }
}

static const char *policy_str(SimPolicy p) {
    switch (p) {
        case SIM_POLICY_FIXED_EQUAL:        return "fixed_equal";
        case SIM_POLICY_FIXED_PROPORTIONAL: return "fixed_proportional";
        case SIM_POLICY_GREEDY_QUEUE:       return "greedy_queue";
        case SIM_POLICY_GREEDY_SPEC:        return "greedy_spec";
        case SIM_POLICY_GREEDY_MARGINAL:    return "greedy_marginal";
        default:                            return "fixed_equal";
    }
}

static const char *day_type_str(DayType d) {
    switch (d) {
        case DAY_WEEKDAY: return "weekday";
        case DAY_WEEKEND: return "weekend";
        case DAY_HOLIDAY: return "holiday";
        default:          return "weekday";
    }
}

static const char *stop_type_str(StopType t) {
    switch (t) {
        case STOP_HUB:         return "hub";
        case STOP_OFFICE:      return "office";
        case STOP_MARKET:      return "market";
        case STOP_RESIDENTIAL: return "residential";
        default:               return "unknown";
    }
}

static void format_hhmm(double min_val, char buf[16]) {
    int total = (int)floor(min_val + 1e-9);
    if (total < 0) total = 0;
    int hh = (total / 60) % 24;
    int mm = total % 60;
    snprintf(buf, 16, "%02d:%02d", hh, mm);
}

static double sanitize_double(double v) {
    return isfinite(v) ? v : 0.0;
}

static Status print_and_free(cJSON *root, char **out) {
    if (!root) return STATUS_ERR_NOMEM;
    char *s = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (!s) return STATUS_ERR_NOMEM;
    *out = s;
    return STATUS_OK;
}

Status api_parse_int_strict(const char *s, int min_val, int max_val, int *out) {
    if (!s || !out) return STATUS_ERR_NULL;
    if (s[0] == '\0' || min_val > max_val) return STATUS_ERR_INVALID;

    size_t i = 0;
    if (s[0] == '-') {
        if (!isdigit((unsigned char)s[1])) return STATUS_ERR_INVALID;
        i = 1;
    } else if (!isdigit((unsigned char)s[0])) {
        return STATUS_ERR_INVALID;
    }
    for (; s[i] != '\0'; i++) {
        if (!isdigit((unsigned char)s[i])) return STATUS_ERR_INVALID;
    }

    errno = 0;
    char *end = NULL;
    long v = strtol(s, &end, 10);
    if (errno == ERANGE || !end || *end != '\0') return STATUS_ERR_INVALID;
    if (v < (long)min_val || v > (long)max_val) return STATUS_ERR_INVALID;

    *out = (int)v;
    return STATUS_OK;
}

Status api_parse_double_strict(const char *s, double min_val, double max_val, double *out) {
    if (!s || !out) return STATUS_ERR_NULL;
    if (s[0] == '\0' || isspace((unsigned char)s[0]) || s[0] == '+') return STATUS_ERR_INVALID;
    if (min_val > max_val) return STATUS_ERR_INVALID;

    errno = 0;
    char *end = NULL;
    double v = strtod(s, &end);
    if (errno == ERANGE || !end || *end != '\0' || !isfinite(v)) return STATUS_ERR_INVALID;
    if (v < min_val || v > max_val) return STATUS_ERR_INVALID;

    *out = v;
    return STATUS_OK;
}

int api_http_status_from_error(Status st, const char **code_out) {
    const char *code = "internal";
    int http = 500;
    switch (st) {
        case STATUS_ERR_INVALID:
            http = 400;
            code = "invalid_argument";
            break;
        case STATUS_ERR_NOT_FOUND:
            http = 404;
            code = "not_found";
            break;
        case STATUS_ERR_EMPTY:
        case STATUS_ERR_DUPLICATE:
            http = 409;
            code = "conflict";
            break;
        case STATUS_ERR_NULL:
        case STATUS_ERR_NOMEM:
        default:
            http = 500;
            code = "internal";
            break;
    }
    if (code_out) *code_out = code;
    return http;
}

char *api_json_error(const char *code, const char *message) {
    cJSON *root = cJSON_CreateObject();
    cJSON *err = cJSON_CreateObject();
    if (!root || !err) {
        cJSON_Delete(root);
        cJSON_Delete(err);
        return NULL;
    }
    cJSON_AddStringToObject(err, "code", code ? code : "internal");
    cJSON_AddStringToObject(err, "message", message ? message : "error");
    cJSON_AddItemToObject(root, "error", err);

    char *s = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    return s;
}

Status api_json_health(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    cJSON *root = cJSON_CreateObject();
    if (!root) return STATUS_ERR_NOMEM;
    if (!cJSON_AddBoolToObject(root, "ok", 1) ||
        !cJSON_AddBoolToObject(root, "sim_running", app_is_running(ctx) ? 1 : 0)) {
        cJSON_Delete(root);
        return STATUS_ERR_NOMEM;
    }
    return print_and_free(root, out);
}

Status api_json_config(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const AppOptions *opt = app_options(ctx);
    const SimConfig *sc = app_sim_config(ctx);
    const NetworkModel *net = app_network(ctx);
    if (!opt || !sc || !net) return STATUS_ERR_NULL;

    cJSON *root = cJSON_CreateObject();
    cJSON *models = cJSON_CreateObject();
    if (!root || !models) {
        cJSON_Delete(root);
        cJSON_Delete(models);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(root, "stops", (double)network_stop_count(net));
    cJSON_AddNumberToObject(root, "routes", (double)network_route_count(net));
    cJSON_AddNumberToObject(root, "buses", (double)opt->n_buses);
    cJSON_AddNumberToObject(root, "reserve", (double)opt->n_reserve);
    cJSON_AddNumberToObject(root, "capacity", (double)sc->bus_capacity);
    cJSON_AddNumberToObject(root, "seed", (double)opt->seed);
    cJSON_AddNumberToObject(root, "start_min", sc->start_min);
    cJSON_AddNumberToObject(root, "end_min", sc->end_min);
    cJSON_AddNumberToObject(root, "slice_min", sc->slice_min);
    cJSON_AddStringToObject(root, "policy", policy_str(sc->policy));
    cJSON_AddStringToObject(root, "predictor", app_active_predictor_name(ctx));
    cJSON_AddBoolToObject(root, "nowcast", sc->nowcast);
    cJSON_AddStringToObject(root, "deadhead", sc->deadhead_mode == SIM_DEADHEAD_ASTAR ? "astar" : "matrix");
    cJSON_AddStringToObject(root, "spacing",
                            (sc->initial_spacing == SIM_SPACING_BY_STOP) ? "stop" : "time");
    cJSON_AddStringToObject(root, "reassign",
                            (sc->reassign_mode == SIM_REASSIGN_DUMP) ? "dump" : "drain");

    cJSON_AddBoolToObject(models, "ma", app_predictor_ma(ctx) != NULL);
    cJSON_AddBoolToObject(models, "rf", app_predictor_rf(ctx) != NULL);
    cJSON_AddItemToObject(root, "models", models);
    cJSON_AddBoolToObject(root, "offline", (opt->offline || opt->no_poll) ? 1 : 0);

    return print_and_free(root, out);
}

Status api_json_graph(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Graph *g = app_graph(ctx);
    if (!g) return STATUS_ERR_NULL;

    cJSON *root = cJSON_CreateObject();
    cJSON *nodes = cJSON_CreateArray();
    cJSON *edges = cJSON_CreateArray();
    if (!root || !nodes || !edges) {
        cJSON_Delete(root);
        cJSON_Delete(nodes);
        cJSON_Delete(edges);
        return STATUS_ERR_NOMEM;
    }

    size_t n_nodes = graph_node_count(g);
    for (size_t i = 0; i < n_nodes; i++) {
        const GraphNode *gn = graph_node(g, (int)i);
        cJSON *row = cJSON_CreateArray();
        if (!gn || !row) {
            cJSON_Delete(row);
            cJSON_Delete(nodes);
            cJSON_Delete(edges);
            cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddItemToArray(row, cJSON_CreateNumber(gn->lat));
        cJSON_AddItemToArray(row, cJSON_CreateNumber(gn->lng));
        cJSON_AddItemToArray(row, cJSON_CreateNumber((double)(gn->is_stop ? 1 : 0)));
        cJSON_AddItemToArray(nodes, row);
    }

    size_t n_edges = graph_edge_count(g);
    for (size_t i = 0; i < n_edges; i++) {
        const Edge *e = graph_edge(g, (int)i);
        const EdgeMeta *meta = graph_edge_meta(g, (int)i);
        cJSON *row = cJSON_CreateArray();
        if (!e || !row) {
            cJSON_Delete(row);
            cJSON_Delete(nodes);
            cJSON_Delete(edges);
            cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        int rcls = meta ? (int)meta->road_class : (int)ROAD_OTHER;
        cJSON_AddItemToArray(row, cJSON_CreateNumber((double)e->from));
        cJSON_AddItemToArray(row, cJSON_CreateNumber((double)e->to));
        cJSON_AddItemToArray(row, cJSON_CreateNumber((double)rcls));
        cJSON_AddItemToArray(edges, row);
    }

    cJSON_AddItemToObject(root, "nodes", nodes);
    cJSON_AddItemToObject(root, "edges", edges);
    return print_and_free(root, out);
}

Status api_json_stops(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const NetworkModel *net = app_network(ctx);
    const Sim *sim = app_sim_const(ctx);
    size_t n_stops = 0;
    const DemandStop *stops = app_stops(ctx, &n_stops);
    if (!net || !sim || !stops) return STATUS_ERR_NULL;

    cJSON *root = cJSON_CreateObject();
    cJSON *arr = cJSON_CreateArray();
    if (!root || !arr) {
        cJSON_Delete(root);
        cJSON_Delete(arr);
        return STATUS_ERR_NOMEM;
    }

    for (size_t i = 0; i < n_stops; i++) {
        cJSON *obj = cJSON_CreateObject();
        if (!obj) {
            cJSON_Delete(arr);
            cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(obj, "idx", (double)i);
        cJSON_AddNumberToObject(obj, "node", (double)stops[i].node);
        cJSON_AddStringToObject(obj, "name", stops[i].name);
        cJSON_AddStringToObject(obj, "type", stop_type_str(stops[i].type));
        cJSON_AddNumberToObject(obj, "scale", stops[i].scale);
        cJSON_AddNumberToObject(obj, "multiplier", sim_stop_multiplier(sim, i));
        cJSON_AddNumberToObject(obj, "lat", stops[i].lat);
        cJSON_AddNumberToObject(obj, "lng", stops[i].lng);
        cJSON_AddNumberToObject(obj, "route", (double)network_stop_route(net, i));
        cJSON_AddNumberToObject(obj, "pos", (double)network_stop_pos(net, i));
        cJSON_AddBoolToObject(obj, "event_active", sim_event_active(sim, i) ? 1 : 0);
        cJSON_AddNumberToObject(obj, "first_flag_min", sanitize_double(sim_first_flag_min(sim, i)));
        cJSON_AddItemToArray(arr, obj);
    }

    cJSON_AddItemToObject(root, "stops", arr);
    return print_and_free(root, out);
}

Status api_json_routes(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const NetworkModel *net = app_network(ctx);
    const Sim *sim = app_sim_const(ctx);
    const Registry *reg = app_registry_const(ctx);
    const SimConfig *sc = app_sim_config(ctx);
    if (!net || !sim || !reg || !sc) return STATUS_ERR_NULL;

    size_t n_routes = network_route_count(net);
    size_t n_stops = network_stop_count(net);
    int hour = (int)floor(sim_now_min(sim) / 60.0);
    if (hour < 0) hour = 0;
    if (hour > 23) hour = 23;

    double *demands = (double *)calloc(n_routes > 0 ? n_routes : 1, sizeof(double));
    int *counts = (int *)calloc(n_routes > 0 ? n_routes : 1, sizeof(int));
    RouteBoardRow *board = (RouteBoardRow *)calloc(n_routes > 0 ? n_routes : 1, sizeof(RouteBoardRow));
    int *ev_stops = (int *)calloc(n_stops > 0 ? n_stops : 1, sizeof(int));
    if (!demands || !counts || !board || !ev_stops) {
        free(demands); free(counts); free(board); free(ev_stops);
        return STATUS_ERR_NOMEM;
    }

    size_t n_ev = 0;
    for (size_t s = 0; s < n_stops; s++) {
        if (sim_event_active(sim, s)) {
            ev_stops[n_ev++] = (int)s;
        }
    }

    const DemandPredictor *pred = app_active_predictor(ctx);
    Status st = network_route_demands(net, pred, hour, sc->day_type,
                                      sim_rain_active(sim), ev_stops, n_ev, demands);
    free(ev_stops);
    if (st != STATUS_OK) {
        free(demands); free(counts); free(board);
        return st;
    }

    for (size_t r = 0; r < n_routes; r++) {
        counts[r] = (int)sim_route_bus_count(sim, r);
    }

    st = registry_route_board(reg, demands, counts, board, n_routes);
    if (st != STATUS_OK) {
        free(demands); free(counts); free(board);
        return st;
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *routes_arr = cJSON_CreateArray();
    cJSON *board_arr = cJSON_CreateArray();
    if (!root || !routes_arr || !board_arr) {
        cJSON_Delete(root); cJSON_Delete(routes_arr); cJSON_Delete(board_arr);
        free(demands); free(counts); free(board);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(root, "hour", (double)hour);
    cJSON_AddStringToObject(root, "basis", pred ? "forecast" : "oracle");

    for (size_t r = 0; r < n_routes; r++) {
        cJSON *robj = cJSON_CreateObject();
        cJSON *sarr = cJSON_CreateArray();
        if (!robj || !sarr) {
            cJSON_Delete(robj); cJSON_Delete(sarr);
            cJSON_Delete(routes_arr); cJSON_Delete(board_arr); cJSON_Delete(root);
            free(demands); free(counts); free(board);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(robj, "id", (double)r);
        const char *rname = network_route_name(net, r);
        cJSON_AddStringToObject(robj, "name", rname ? rname : "");

        size_t scnt = network_route_stop_count(net, r);
        for (size_t k = 0; k < scnt; k++) {
            cJSON_AddItemToArray(sarr, cJSON_CreateNumber((double)network_route_stop(net, r, k)));
        }
        cJSON_AddItemToObject(robj, "stops", sarr);

        double loop_s = network_route_loop_time_s(net, r, COST_TRAFFIC);
        if (loop_s < 0.0) {
            loop_s = network_route_loop_time_s(net, r, COST_STATIC);
        }
        double cycle_s = network_route_cycle_s(net, r);
        double prio = demands[r] / (double)(counts[r] + 1);

        cJSON_AddNumberToObject(robj, "loop_min", sanitize_double(loop_s / 60.0));
        cJSON_AddNumberToObject(robj, "cycle_min", sanitize_double(cycle_s / 60.0));
        cJSON_AddNumberToObject(robj, "buses", (double)counts[r]);
        cJSON_AddNumberToObject(robj, "demand", demands[r]);
        cJSON_AddNumberToObject(robj, "priority", prio);
        cJSON_AddItemToArray(routes_arr, robj);
    }

    for (size_t i = 0; i < n_routes; i++) {
        cJSON *bobj = cJSON_CreateObject();
        if (!bobj) {
            cJSON_Delete(routes_arr); cJSON_Delete(board_arr); cJSON_Delete(root);
            free(demands); free(counts); free(board);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(bobj, "route_id", (double)board[i].route_id);
        cJSON_AddNumberToObject(bobj, "priority", board[i].priority);
        cJSON_AddNumberToObject(bobj, "demand", board[i].demand);
        cJSON_AddNumberToObject(bobj, "buses", (double)board[i].buses);
        cJSON_AddItemToArray(board_arr, bobj);
    }

    free(demands);
    free(counts);
    free(board);

    cJSON_AddItemToObject(root, "routes", routes_arr);
    cJSON_AddItemToObject(root, "board", board_arr);
    return print_and_free(root, out);
}

Status api_json_geometry(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Graph *g = app_graph(ctx);
    const NetworkModel *net = app_network(ctx);
    if (!g || !net) return STATUS_ERR_NULL;

    cJSON *root = cJSON_CreateObject();
    cJSON *legs = cJSON_CreateArray();
    cJSON *blocked = cJSON_CreateArray();
    if (!root || !legs || !blocked) {
        cJSON_Delete(root); cJSON_Delete(legs); cJSON_Delete(blocked);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(root, "version", (double)app_geometry_version(ctx));

    size_t n_routes = network_route_count(net);
    for (size_t r = 0; r < n_routes; r++) {
        size_t scnt = network_route_stop_count(net, r);
        for (size_t k = 0; k < scnt; k++) {
            int from_stop = network_route_stop(net, r, k);
            int to_stop = network_route_stop(net, r, (k + 1) % scnt);
            const PathResult *p = network_leg_path(net, r, k);
            double t_s = network_leg_time_s(net, r, k, COST_TRAFFIC);

            cJSON *lobj = cJSON_CreateObject();
            cJSON *parr = cJSON_CreateArray();
            if (!lobj || !parr) {
                cJSON_Delete(lobj); cJSON_Delete(parr);
                cJSON_Delete(legs); cJSON_Delete(blocked); cJSON_Delete(root);
                return STATUS_ERR_NOMEM;
            }
            cJSON_AddNumberToObject(lobj, "route", (double)r);
            cJSON_AddNumberToObject(lobj, "leg", (double)k);
            cJSON_AddNumberToObject(lobj, "from_stop", (double)from_stop);
            cJSON_AddNumberToObject(lobj, "to_stop", (double)to_stop);
            cJSON_AddNumberToObject(lobj, "time_s", sanitize_double(t_s));

            if (p && p->found && p->nodes) {
                for (size_t idx = 0; idx < p->node_count; idx++) {
                    const GraphNode *gn = graph_node(g, p->nodes[idx]);
                    if (!gn) continue;
                    cJSON *pt = cJSON_CreateArray();
                    if (!pt) {
                        cJSON_Delete(parr); cJSON_Delete(lobj);
                        cJSON_Delete(legs); cJSON_Delete(blocked); cJSON_Delete(root);
                        return STATUS_ERR_NOMEM;
                    }
                    cJSON_AddItemToArray(pt, cJSON_CreateNumber(gn->lat));
                    cJSON_AddItemToArray(pt, cJSON_CreateNumber(gn->lng));
                    cJSON_AddItemToArray(parr, pt);
                }
            }
            cJSON_AddItemToObject(lobj, "path", parr);
            cJSON_AddItemToArray(legs, lobj);
        }
    }

    size_t n_edges = graph_edge_count(g);
    for (size_t e_idx = 0; e_idx < n_edges; e_idx++) {
        const Edge *e = graph_edge(g, (int)e_idx);
        if (!e || !e->blocked) continue;
        const GraphNode *n1 = graph_node(g, e->from);
        const GraphNode *n2 = graph_node(g, e->to);
        if (!n1 || !n2) continue;

        cJSON *seg = cJSON_CreateArray();
        cJSON *p1 = cJSON_CreateArray();
        cJSON *p2 = cJSON_CreateArray();
        if (!seg || !p1 || !p2) {
            cJSON_Delete(seg); cJSON_Delete(p1); cJSON_Delete(p2);
            cJSON_Delete(legs); cJSON_Delete(blocked); cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddItemToArray(p1, cJSON_CreateNumber(n1->lat));
        cJSON_AddItemToArray(p1, cJSON_CreateNumber(n1->lng));
        cJSON_AddItemToArray(p2, cJSON_CreateNumber(n2->lat));
        cJSON_AddItemToArray(p2, cJSON_CreateNumber(n2->lng));
        cJSON_AddItemToArray(seg, p1);
        cJSON_AddItemToArray(seg, p2);
        cJSON_AddItemToArray(blocked, seg);
    }

    cJSON_AddItemToObject(root, "legs", legs);
    cJSON_AddItemToObject(root, "blocked", blocked);
    return print_and_free(root, out);
}

Status api_json_state(AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    app_sync_after_step(ctx);
    Sim *sim = app_sim(ctx);
    const NetworkModel *net = app_network(ctx);
    const SimConfig *sc = app_sim_config(ctx);
    if (!sim || !net || !sc) return STATUS_ERR_NULL;

    RouteManager *rm = network_route_manager(net);
    double now_min = sim_now_min(sim);
    char hhmm[16];
    format_hhmm(now_min, hhmm);

    SimStats st;
    memset(&st, 0, sizeof(st));
    Status sret = sim_stats(sim, &st);
    if (sret != STATUS_OK) return sret;

    cJSON *root = cJSON_CreateObject();
    cJSON *buses_arr = cJSON_CreateArray();
    cJSON *queues_arr = cJSON_CreateArray();
    cJSON *summary = cJSON_CreateObject();
    if (!root || !buses_arr || !queues_arr || !summary) {
        cJSON_Delete(root); cJSON_Delete(buses_arr); cJSON_Delete(queues_arr); cJSON_Delete(summary);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(root, "clock_min", now_min);
    cJSON_AddStringToObject(root, "clock", hhmm);
    cJSON_AddBoolToObject(root, "running", app_is_running(ctx) ? 1 : 0);
    cJSON_AddBoolToObject(root, "finished", sim_finished(sim) ? 1 : 0);
    cJSON_AddNumberToObject(root, "speed", app_speed(ctx));
    cJSON_AddStringToObject(root, "day_type", day_type_str(sc->day_type));
    cJSON_AddBoolToObject(root, "rain", sim_rain_active(sim) ? 1 : 0);
    cJSON_AddStringToObject(root, "policy", policy_str(sim_policy(sim)));
    cJSON_AddStringToObject(root, "traffic_source", app_traffic_source_str(ctx));
    cJSON_AddNumberToObject(root, "geometry_version", (double)app_geometry_version(ctx));
    cJSON_AddNumberToObject(root, "history_size", (double)(rm ? rm_history_size(rm) : 0U));

    size_t n_buses = sim_bus_count(sim);
    for (size_t i = 0; i < n_buses; i++) {
        SimBusInfo bi;
        SimBusMotion bm;
        memset(&bi, 0, sizeof(bi));
        memset(&bm, 0, sizeof(bm));
        sim_bus_info(sim, i, &bi);
        sim_bus_motion(sim, i, &bm);

        cJSON *bobj = cJSON_CreateObject();
        cJSON *mobj = cJSON_CreateObject();
        if (!bobj || !mobj) {
            cJSON_Delete(bobj); cJSON_Delete(mobj);
            cJSON_Delete(buses_arr); cJSON_Delete(queues_arr); cJSON_Delete(summary); cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(bobj, "id", (double)bi.id);
        cJSON_AddStringToObject(bobj, "state", bus_state_str(bi.state));
        cJSON_AddNumberToObject(bobj, "route", (double)bi.route);
        cJSON_AddNumberToObject(bobj, "stop_idx", (double)bi.stop_idx);
        cJSON_AddNumberToObject(bobj, "initial_stop", bi.initial_stop);
        cJSON_AddNumberToObject(bobj, "load", (double)bi.load);
        cJSON_AddNumberToObject(bobj, "pending_route", (double)bi.pending_route);

        cJSON_AddBoolToObject(mobj, "moving", bm.moving ? 1 : 0);
        cJSON_AddNumberToObject(mobj, "leg_route", (double)bm.route);
        cJSON_AddNumberToObject(mobj, "leg_index", (double)bm.leg_index);
        cJSON_AddNumberToObject(mobj, "from_stop", (double)bm.from_stop);
        cJSON_AddNumberToObject(mobj, "to_stop", (double)bm.to_stop);
        cJSON_AddNumberToObject(mobj, "depart_s", bm.depart_s);
        cJSON_AddNumberToObject(mobj, "arrive_s", bm.arrive_s);
        cJSON_AddItemToObject(bobj, "motion", mobj);

        cJSON_AddItemToArray(buses_arr, bobj);
    }

    size_t n_stops = network_stop_count(net);
    for (size_t i = 0; i < n_stops; i++) {
        long q = sim_queue_length(sim, i);
        cJSON *qobj = cJSON_CreateObject();
        if (!qobj) {
            cJSON_Delete(buses_arr); cJSON_Delete(queues_arr); cJSON_Delete(summary); cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(qobj, "stop", (double)i);
        cJSON_AddNumberToObject(qobj, "waiting", (double)(q >= 0 ? q : 0L));
        cJSON_AddItemToArray(queues_arr, qobj);
    }

    cJSON_AddNumberToObject(summary, "arrived", (double)st.arrived);
    cJSON_AddNumberToObject(summary, "boarded", (double)st.boarded);
    cJSON_AddNumberToObject(summary, "still_waiting", (double)st.still_waiting);
    cJSON_AddNumberToObject(summary, "mean_wait_boarded_s", sanitize_double(st.mean_wait_boarded_s));
    cJSON_AddNumberToObject(summary, "mean_wait_incl_censored_s", sanitize_double(st.mean_wait_incl_censored_s));
    cJSON_AddNumberToObject(summary, "p95_s", sanitize_double(st.p95_s));

    cJSON_AddItemToObject(root, "buses", buses_arr);
    cJSON_AddItemToObject(root, "queues", queues_arr);
    cJSON_AddItemToObject(root, "summary", summary);
    return print_and_free(root, out);
}

Status api_json_bus(const AppCtx *ctx, int bus_id, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Sim *sim = app_sim_const(ctx);
    const Registry *reg = app_registry_const(ctx);
    if (!sim || !reg) return STATUS_ERR_NULL;

    if (bus_id < 0 || (size_t)bus_id >= sim_bus_count(sim)) {
        return STATUS_ERR_NOT_FOUND;
    }
    const Bus *rb = registry_bus(reg, bus_id);
    if (!rb) return STATUS_ERR_NOT_FOUND;

    SimBusInfo bi;
    memset(&bi, 0, sizeof(bi));
    Status st = sim_bus_info(sim, (size_t)bus_id, &bi);
    if (st != STATUS_OK) return st;

    JourneyRecord *recs = (JourneyRecord *)calloc(REGISTRY_MAX_JOURNEYS, sizeof(JourneyRecord));
    if (!recs) return STATUS_ERR_NOMEM;
    size_t n_journeys = 0;
    st = registry_journeys(reg, bus_id, recs, REGISTRY_MAX_JOURNEYS, &n_journeys);
    if (st != STATUS_OK) {
        free(recs);
        return st;
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *jarr = cJSON_CreateArray();
    if (!root || !jarr) {
        cJSON_Delete(root); cJSON_Delete(jarr);
        free(recs);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(root, "id", (double)bi.id);
    cJSON_AddStringToObject(root, "state", bus_state_str(bi.state));
    cJSON_AddNumberToObject(root, "route", (double)bi.route);
    cJSON_AddNumberToObject(root, "stop_idx", (double)bi.stop_idx);
    cJSON_AddNumberToObject(root, "load", (double)bi.load);
    cJSON_AddNumberToObject(root, "capacity", (double)rb->capacity);
    cJSON_AddNumberToObject(root, "depot", (double)rb->depot_id);

    for (size_t i = 0; i < n_journeys; i++) {
        cJSON *jobj = cJSON_CreateObject();
        if (!jobj) {
            cJSON_Delete(jarr); cJSON_Delete(root);
            free(recs);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(jobj, "trip_id", (double)recs[i].trip_id);
        cJSON_AddNumberToObject(jobj, "route_id", (double)recs[i].route_id);
        cJSON_AddNumberToObject(jobj, "start_min", recs[i].start_time);
        cJSON_AddNumberToObject(jobj, "end_min", recs[i].end_time);
        cJSON_AddNumberToObject(jobj, "passengers", (double)recs[i].passengers_carried);
        cJSON_AddItemToArray(jarr, jobj);
    }

    free(recs);
    cJSON_AddItemToObject(root, "journeys", jarr);
    return print_and_free(root, out);
}

Status api_json_schedule(const AppCtx *ctx, int has_from, int from_min,
                         int has_to, int to_min, int has_route, int route_id, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Sim *sim = app_sim_const(ctx);
    const NetworkModel *net = app_network(ctx);
    const Registry *reg = app_registry_const(ctx);
    if (!sim || !net || !reg) return STATUS_ERR_NULL;

    int eff_from = from_min;
    int eff_to = to_min;
    int eff_route = has_route ? route_id : -1;

    if (!has_from) {
        eff_from = (int)floor(sim_now_min(sim));
        if (eff_from < 0) eff_from = 0;
        if (eff_from >= 1440) eff_from = 1320;
    }
    if (!has_to) {
        eff_to = eff_from + 120;
        if (eff_to > 1440) eff_to = 1440;
    }

    if (eff_from < 0 || eff_to > 1440 || eff_from >= eff_to) {
        return STATUS_ERR_INVALID;
    }
    if (eff_route < -1 || eff_route >= (int)network_route_count(net)) {
        return STATUS_ERR_INVALID;
    }

    Trip *trips = (Trip *)calloc(API_MAX_SCHEDULE_TRIPS, sizeof(Trip));
    if (!trips) return STATUS_ERR_NOMEM;

    size_t n_trips = 0;
    Status st = registry_trips(reg, eff_from, eff_to, eff_route, trips, API_MAX_SCHEDULE_TRIPS, &n_trips);
    if (st != STATUS_OK) {
        free(trips);
        return st;
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *avl = cJSON_CreateObject();
    cJSON *arr = cJSON_CreateArray();
    if (!root || !avl || !arr) {
        cJSON_Delete(root); cJSON_Delete(avl); cJSON_Delete(arr);
        free(trips);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(root, "from", (double)eff_from);
    cJSON_AddNumberToObject(root, "to", (double)eff_to);
    cJSON_AddNumberToObject(root, "count", (double)n_trips);

    cJSON_AddNumberToObject(avl, "size", (double)registry_trip_count(reg));
    cJSON_AddNumberToObject(avl, "height", (double)registry_timetable_height(reg));
    cJSON_AddBoolToObject(avl, "balanced", registry_timetable_balanced(reg) == 1);
    cJSON_AddItemToObject(root, "avl", avl);

    for (size_t i = 0; i < n_trips; i++) {
        cJSON *tobj = cJSON_CreateObject();
        if (!tobj) {
            cJSON_Delete(arr); cJSON_Delete(root);
            free(trips);
            return STATUS_ERR_NOMEM;
        }
        char hhmm[16];
        format_hhmm((double)trips[i].departure_time, hhmm);
        cJSON_AddNumberToObject(tobj, "trip_id", (double)trips[i].trip_id);
        cJSON_AddNumberToObject(tobj, "route_id", (double)trips[i].route_id);
        cJSON_AddNumberToObject(tobj, "bus_id", (double)trips[i].bus_id);
        cJSON_AddNumberToObject(tobj, "departure_min", (double)trips[i].departure_time);
        cJSON_AddStringToObject(tobj, "departure", hhmm);
        cJSON_AddItemToArray(arr, tobj);
    }

    free(trips);
    cJSON_AddItemToObject(root, "trips", arr);
    return print_and_free(root, out);
}

Status api_json_tree(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Registry *reg = app_registry_const(ctx);
    if (!reg) return STATUS_ERR_NULL;

    size_t tcnt = registry_tree_count(reg);
    RegTreeRow *rows = (RegTreeRow *)calloc(tcnt > 0 ? tcnt : 1, sizeof(RegTreeRow));
    if (!rows) return STATUS_ERR_NOMEM;

    size_t n_rows = 0;
    Status st = registry_tree_rows(reg, rows, tcnt, &n_rows);
    if (st != STATUS_OK) {
        free(rows);
        return st;
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *nodes = cJSON_CreateArray();
    if (!root || !nodes) {
        cJSON_Delete(root); cJSON_Delete(nodes);
        free(rows);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(root, "count", (double)n_rows);
    cJSON_AddNumberToObject(root, "height", (double)registry_tree_height(reg));

    for (size_t i = 0; i < n_rows; i++) {
        cJSON *obj = cJSON_CreateObject();
        if (!obj) {
            cJSON_Delete(nodes); cJSON_Delete(root);
            free(rows);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(obj, "row", (double)i);
        cJSON_AddNumberToObject(obj, "parent", (double)rows[i].parent_row);
        cJSON_AddNumberToObject(obj, "depth", (double)rows[i].depth);
        cJSON_AddNumberToObject(obj, "kind", (double)rows[i].kind);
        cJSON_AddNumberToObject(obj, "id", (double)rows[i].id);
        cJSON_AddStringToObject(obj, "name", rows[i].name);
        cJSON_AddItemToArray(nodes, obj);
    }

    free(rows);
    cJSON_AddItemToObject(root, "nodes", nodes);
    return print_and_free(root, out);
}

Status api_json_forecast(const AppCtx *ctx, int stop_idx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Sim *sim = app_sim_const(ctx);
    const SimConfig *sc = app_sim_config(ctx);
    size_t n_stops = 0;
    const DemandStop *stops = app_stops(ctx, &n_stops);
    if (!sim || !sc || !stops) return STATUS_ERR_NULL;

    if (stop_idx < 0 || (size_t)stop_idx >= n_stops) {
        return STATUS_ERR_NOT_FOUND;
    }

    const DemandStop *ds = &stops[stop_idx];
    int rain = sim_rain_active(sim);
    int event = sim_event_active(sim, (size_t)stop_idx);
    const DemandPredictor *ma = app_predictor_ma(ctx);
    const DemandPredictor *rf = app_predictor_rf(ctx);

    cJSON *root = cJSON_CreateObject();
    cJSON *hours = cJSON_CreateArray();
    if (!root || !hours) {
        cJSON_Delete(root); cJSON_Delete(hours);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(root, "stop", (double)stop_idx);
    cJSON_AddStringToObject(root, "name", ds->name);
    cJSON_AddStringToObject(root, "type", stop_type_str(ds->type));
    cJSON_AddStringToObject(root, "day_type", day_type_str(sc->day_type));
    cJSON_AddBoolToObject(root, "rain", rain ? 1 : 0);
    cJSON_AddBoolToObject(root, "event_active", event ? 1 : 0);

    for (int h = 0; h < 24; h++) {
        cJSON *hobj = cJSON_CreateObject();
        if (!hobj) {
            cJSON_Delete(hours); cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        double oracle = demand_expected(ds->type, ds->scale, h, sc->day_type, rain, event);
        cJSON_AddNumberToObject(hobj, "hour", (double)h);
        cJSON_AddNumberToObject(hobj, "oracle", sanitize_double(oracle));

        if (ma) {
            double v = dp_predict(ma, ds->node, ds->type, ds->scale, h, sc->day_type, rain, event);
            cJSON_AddNumberToObject(hobj, "ma", sanitize_double(v));
        } else {
            cJSON_AddNullToObject(hobj, "ma");
        }

        if (rf) {
            double v = dp_predict(rf, ds->node, ds->type, ds->scale, h, sc->day_type, rain, event);
            cJSON_AddNumberToObject(hobj, "rf", sanitize_double(v));
        } else {
            cJSON_AddNullToObject(hobj, "rf");
        }

        cJSON_AddNumberToObject(hobj, "observed", (double)sim_stop_hour_arrivals(sim, (size_t)stop_idx, h));
        cJSON_AddItemToArray(hours, hobj);
    }

    cJSON_AddItemToObject(root, "hours", hours);
    return print_and_free(root, out);
}

Status api_json_metrics(AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    Sim *sim = app_sim(ctx);
    const NetworkModel *net = app_network(ctx);
    if (!sim || !net) return STATUS_ERR_NULL;

    SimStats st;
    memset(&st, 0, sizeof(st));
    Status sret = sim_stats(sim, &st);
    if (sret != STATUS_OK) return sret;

    cJSON *root = cJSON_CreateObject();
    cJSON *sim_obj = cJSON_CreateObject();
    cJSON *routes_arr = cJSON_CreateArray();
    cJSON *traffic_obj = cJSON_CreateObject();
    if (!root || !sim_obj || !routes_arr || !traffic_obj) {
        cJSON_Delete(root); cJSON_Delete(sim_obj); cJSON_Delete(routes_arr); cJSON_Delete(traffic_obj);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddNumberToObject(sim_obj, "arrived", (double)st.arrived);
    cJSON_AddNumberToObject(sim_obj, "boarded", (double)st.boarded);
    cJSON_AddNumberToObject(sim_obj, "still_waiting", (double)st.still_waiting);
    cJSON_AddNumberToObject(sim_obj, "wait_sum_s", sanitize_double(st.wait_sum_s));
    cJSON_AddNumberToObject(sim_obj, "wait_max_s", sanitize_double(st.wait_max_s));
    cJSON_AddNumberToObject(sim_obj, "mean_wait_boarded_s", sanitize_double(st.mean_wait_boarded_s));
    cJSON_AddNumberToObject(sim_obj, "mean_wait_incl_censored_s", sanitize_double(st.mean_wait_incl_censored_s));
    cJSON_AddNumberToObject(sim_obj, "p50_s", sanitize_double(st.p50_s));
    cJSON_AddNumberToObject(sim_obj, "p95_s", sanitize_double(st.p95_s));
    cJSON_AddNumberToObject(sim_obj, "full_bus_events", (double)st.full_bus_events);
    cJSON_AddNumberToObject(sim_obj, "forced_dumps", (double)st.forced_dumps);
    cJSON_AddNumberToObject(sim_obj, "stranded_by_breakdown", (double)st.stranded_by_breakdown);
    cJSON_AddNumberToObject(sim_obj, "bus_arrivals", (double)st.bus_arrivals);
    cJSON_AddNumberToObject(sim_obj, "moves_applied", (double)st.moves_applied);
    cJSON_AddNumberToObject(sim_obj, "deadhead_s_total", sanitize_double(st.deadhead_s_total));
    cJSON_AddNumberToObject(sim_obj, "anomaly_flags", (double)st.anomaly_flags);
    cJSON_AddNumberToObject(sim_obj, "emergency_dispatches", (double)st.emergency_dispatches);
    cJSON_AddNumberToObject(sim_obj, "stalled_s", sanitize_double(st.stalled_s));
    cJSON_AddNumberToObject(sim_obj, "mean_load_factor", sanitize_double(st.mean_load_factor));
    cJSON_AddNumberToObject(sim_obj, "decisions", (double)st.decisions);
    cJSON_AddNumberToObject(sim_obj, "decisions_applied", (double)st.decisions_applied);

    size_t n_routes = network_route_count(net);
    for (size_t r = 0; r < n_routes; r++) {
        SimRouteStats rs;
        memset(&rs, 0, sizeof(rs));
        sim_route_stats(sim, r, &rs);
        cJSON *robj = cJSON_CreateObject();
        if (!robj) {
            cJSON_Delete(sim_obj); cJSON_Delete(routes_arr); cJSON_Delete(traffic_obj); cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(robj, "route", (double)r);
        cJSON_AddNumberToObject(robj, "boarded", (double)rs.boarded);
        cJSON_AddNumberToObject(robj, "still_waiting", (double)rs.still_waiting);
        cJSON_AddNumberToObject(robj, "mean_wait_s", sanitize_double(rs.mean_wait_s));
        cJSON_AddNumberToObject(robj, "max_wait_s", sanitize_double(rs.wait_max_s));
        cJSON_AddItemToArray(routes_arr, robj);
    }

    const char *ml_raw = app_ml_metrics_json(ctx);
    cJSON *ml_item = NULL;
    if (ml_raw) {
        ml_item = cJSON_Parse(ml_raw);
    }
    if (!ml_item) {
        ml_item = cJSON_CreateNull();
    }
    if (!ml_item) {
        cJSON_Delete(sim_obj); cJSON_Delete(routes_arr); cJSON_Delete(traffic_obj); cJSON_Delete(root);
        return STATUS_ERR_NOMEM;
    }

    const char *opt_raw = app_last_optimize_json(ctx);
    cJSON *opt_item = NULL;
    if (opt_raw) {
        opt_item = cJSON_Parse(opt_raw);
    }
    if (!opt_item) {
        opt_item = cJSON_CreateNull();
    }
    if (!opt_item) {
        cJSON_Delete(ml_item); cJSON_Delete(sim_obj); cJSON_Delete(routes_arr); cJSON_Delete(traffic_obj); cJSON_Delete(root);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddStringToObject(traffic_obj, "source", app_traffic_source_str(ctx));
    cJSON_AddNumberToObject(traffic_obj, "calls", (double)app_traffic_calls(ctx));
    cJSON_AddNumberToObject(traffic_obj, "live_corridors", (double)app_traffic_live_corridors(ctx));
    cJSON_AddStringToObject(traffic_obj, "last_error", app_traffic_last_error(ctx));

    cJSON_AddItemToObject(root, "sim", sim_obj);
    cJSON_AddItemToObject(root, "routes", routes_arr);
    cJSON_AddItemToObject(root, "ml", ml_item);
    cJSON_AddItemToObject(root, "last_optimize", opt_item);
    cJSON_AddItemToObject(root, "traffic", traffic_obj);

    return print_and_free(root, out);
}

Status api_json_alerts(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Sim *sim = app_sim_const(ctx);
    size_t n_stops = 0;
    const DemandStop *stops = app_stops(ctx, &n_stops);
    if (!sim || !stops) return STATUS_ERR_NULL;

    cJSON *root = cJSON_CreateObject();
    cJSON *flags_arr = cJSON_CreateArray();
    cJSON *log_arr = cJSON_CreateArray();
    if (!root || !flags_arr || !log_arr) {
        cJSON_Delete(root); cJSON_Delete(flags_arr); cJSON_Delete(log_arr);
        return STATUS_ERR_NOMEM;
    }

    size_t n_flags = sim_flag_count(sim);
    for (size_t i = 0; i < n_flags; i++) {
        AnomalyFlag fl;
        if (sim_flag(sim, i, &fl) != STATUS_OK) continue;
        cJSON *fobj = cJSON_CreateObject();
        if (!fobj) {
            cJSON_Delete(flags_arr); cJSON_Delete(log_arr); cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        const char *sname = (fl.stop < n_stops) ? stops[fl.stop].name : "";
        cJSON_AddNumberToObject(fobj, "stop", (double)fl.stop);
        cJSON_AddStringToObject(fobj, "name", sname);
        cJSON_AddNumberToObject(fobj, "time_min", sanitize_double(sim_first_flag_min(sim, fl.stop)));
        cJSON_AddNumberToObject(fobj, "observed", (double)fl.observed);
        cJSON_AddNumberToObject(fobj, "expected", sanitize_double(fl.expected));
        cJSON_AddNumberToObject(fobj, "z", sanitize_double(fl.z_score));
        cJSON_AddItemToArray(flags_arr, fobj);
    }

    /* sim_log_count reports total logged lines; sim_log_line returns NULL past stored ring cap */
    size_t total_reported = sim_log_count(sim);
    size_t stored = 0;
    while (stored < total_reported && sim_log_line(sim, stored) != NULL) {
        stored++;
    }
    size_t start_idx = (stored > API_MAX_LOG_LINES) ? (stored - API_MAX_LOG_LINES) : 0U;
    for (size_t i = start_idx; i < stored; i++) {
        const char *line = sim_log_line(sim, i);
        if (line) {
            cJSON_AddItemToArray(log_arr, cJSON_CreateString(line));
        }
    }

    cJSON_AddItemToObject(root, "flags", flags_arr);
    cJSON_AddItemToObject(root, "log", log_arr);
    return print_and_free(root, out);
}

Status api_json_history(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const NetworkModel *net = app_network(ctx);
    if (!net) return STATUS_ERR_NULL;
    const RouteManager *rm = network_route_manager(net);

    cJSON *root = cJSON_CreateObject();
    cJSON *entries = cJSON_CreateArray();
    if (!root || !entries) {
        cJSON_Delete(root); cJSON_Delete(entries);
        return STATUS_ERR_NOMEM;
    }

    size_t hsz = rm ? rm_history_size(rm) : 0U;
    cJSON_AddNumberToObject(root, "size", (double)hsz);

    for (size_t i = 0; i < hsz; i++) {
        char buf[128];
        buf[0] = '\0';
        if (rm_history_describe(rm, i, buf, sizeof(buf)) == STATUS_OK) {
            cJSON_AddItemToArray(entries, cJSON_CreateString(buf));
        }
    }

    cJSON_AddItemToObject(root, "entries", entries);
    return print_and_free(root, out);
}

static cJSON *parse_json_object_strict(const char *body) {
    if (!body) return NULL;
    const char *end = NULL;
    cJSON *root = cJSON_ParseWithOpts(body, &end, 0);
    if (!root || !end) {
        cJSON_Delete(root);
        return NULL;
    }
    while (*end != '\0' && isspace((unsigned char)*end)) {
        end++;
    }
    if (*end != '\0' || !cJSON_IsObject(root)) {
        cJSON_Delete(root);
        return NULL;
    }
    return root;
}

static Status json_get_strict_int(const cJSON *obj, const char *key, int min_v, int max_v,
                                  int *present, int *out) {
    cJSON *item = cJSON_GetObjectItemCaseSensitive(obj, key);
    if (!item) {
        if (present) *present = 0;
        return STATUS_OK;
    }
    if (!cJSON_IsNumber(item) || !isfinite(item->valuedouble)) {
        return STATUS_ERR_INVALID;
    }
    double v = item->valuedouble;
    if (floor(v) != v || v < (double)min_v || v > (double)max_v) {
        return STATUS_ERR_INVALID;
    }
    if (present) *present = 1;
    if (out) *out = (int)v;
    return STATUS_OK;
}

Status api_json_eval(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const char *path = app_eval_path(ctx);
    if (!path || path[0] == '\0') return STATUS_ERR_NOT_FOUND;

    FILE *fp = fopen(path, "rb");
    if (!fp) return STATUS_ERR_NOT_FOUND;

    if (fseek(fp, 0, SEEK_END) != 0) {
        fclose(fp);
        return STATUS_ERR_NULL;
    }
    long sz = ftell(fp);
    if (sz <= 0 || sz > 2097152L) {
        fclose(fp);
        return STATUS_ERR_NULL;
    }
    if (fseek(fp, 0, SEEK_SET) != 0) {
        fclose(fp);
        return STATUS_ERR_NULL;
    }

    char *buf = (char *)malloc((size_t)sz + 1U);
    if (!buf) {
        fclose(fp);
        return STATUS_ERR_NOMEM;
    }
    size_t nread = fread(buf, 1, (size_t)sz, fp);
    fclose(fp);
    buf[nread] = '\0';

    const char *end = NULL;
    cJSON *parsed = cJSON_ParseWithOpts(buf, &end, 0);
    if (parsed && end) {
        while (*end != '\0' && isspace((unsigned char)*end)) {
            end++;
        }
    }
    if (!parsed || !end || *end != '\0') {
        cJSON_Delete(parsed);
        free(buf);
        /* Mapped to HTTP 500 for malformed summary JSON */
        return STATUS_ERR_NULL;
    }
    free(buf);
    return print_and_free(parsed, out);
}

Status api_json_sim_control_parse(const char *body, char *action_buf, size_t action_cap,
                                  int *has_action, int *has_speed, double *speed_out) {
    int dummy_has_t = 0;
    double dummy_t = 0.0;
    return api_json_sim_control_parse_ext(body, action_buf, action_cap,
                                          has_action, has_speed, speed_out,
                                          &dummy_has_t, &dummy_t);
}

Status api_json_sim_control_parse_ext(const char *body, char *action_buf, size_t action_cap,
                                      int *has_action, int *has_speed, double *speed_out,
                                      int *has_time_min, double *time_min_out) {
    if (!body || !action_buf || !has_action || !has_speed || !speed_out ||
        !has_time_min || !time_min_out) {
        return STATUS_ERR_NULL;
    }
    if (action_cap == 0) return STATUS_ERR_INVALID;

    action_buf[0] = '\0';
    *has_action = 0;
    *has_speed = 0;
    *speed_out = 0.0;
    *has_time_min = 0;
    *time_min_out = 0.0;

    cJSON *root = parse_json_object_strict(body);
    if (!root) return STATUS_ERR_INVALID;

    cJSON *j_act = cJSON_GetObjectItemCaseSensitive(root, "action");
    if (j_act != NULL) {
        if (!cJSON_IsString(j_act) || !j_act->valuestring ||
            strlen(j_act->valuestring) >= action_cap) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        const char *a = j_act->valuestring;
        if (strcmp(a, "start") != 0 && strcmp(a, "pause") != 0 &&
            strcmp(a, "resume") != 0 && strcmp(a, "speed") != 0 &&
            strcmp(a, "reset") != 0 && strcmp(a, "seek") != 0) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        snprintf(action_buf, action_cap, "%s", a);
        *has_action = 1;
    }

    cJSON *j_spd = cJSON_GetObjectItemCaseSensitive(root, "speed");
    if (j_spd != NULL) {
        if (!cJSON_IsNumber(j_spd) || !isfinite(j_spd->valuedouble) ||
            j_spd->valuedouble < 1.0 || j_spd->valuedouble > 3600.0) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        *has_speed = 1;
        *speed_out = j_spd->valuedouble;
    }

    cJSON *j_t = cJSON_GetObjectItemCaseSensitive(root, "time_min");
    if (j_t != NULL) {
        if (!cJSON_IsNumber(j_t) || !isfinite(j_t->valuedouble) ||
            j_t->valuedouble < 0.0 || j_t->valuedouble > 1440.0) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        *has_time_min = 1;
        *time_min_out = j_t->valuedouble;
    }

    cJSON_Delete(root);

    if (!*has_action && !*has_speed) return STATUS_ERR_INVALID;
    if (*has_action && strcmp(action_buf, "speed") == 0 && !*has_speed) {
        return STATUS_ERR_INVALID;
    }
    if (*has_action && strcmp(action_buf, "seek") == 0 && !*has_time_min) {
        return STATUS_ERR_INVALID;
    }
    if (*has_time_min && (!*has_action || strcmp(action_buf, "seek") != 0)) {
        return STATUS_ERR_INVALID;
    }
    return STATUS_OK;
}

Status api_json_sim_control_ok(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Sim *sim = app_sim_const(ctx);
    if (!sim) return STATUS_ERR_NULL;

    cJSON *root = cJSON_CreateObject();
    if (!root) return STATUS_ERR_NOMEM;
    cJSON_AddBoolToObject(root, "ok", 1);
    cJSON_AddNumberToObject(root, "clock_min", sim_now_min(sim));
    cJSON_AddBoolToObject(root, "running", app_is_running(ctx) ? 1 : 0);
    cJSON_AddNumberToObject(root, "speed", app_speed(ctx));
    return print_and_free(root, out);
}

Status api_json_handle_scenario(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;

    const Graph *g = app_graph(ctx);
    const NetworkModel *net = app_network(ctx);
    const Sim *sim = app_sim_const(ctx);
    if (!g || !net || !sim) return STATUS_ERR_NULL;

    cJSON *root = parse_json_object_strict(body);
    if (!root) return STATUS_ERR_INVALID;

    cJSON *j_kind = cJSON_GetObjectItemCaseSensitive(root, "kind");
    if (!cJSON_IsString(j_kind) || !j_kind->valuestring) {
        cJSON_Delete(root);
        return STATUS_ERR_INVALID;
    }
    const char *kind_str = j_kind->valuestring;

    SimScenarioKind skind = SIM_SCEN_RAIN_ON;
    int needs_arg = 0; /* 0=none, 1=stop, 2=bus, 3=edge_or_route_leg */
    if (strcmp(kind_str, "rain_on") == 0) { skind = SIM_SCEN_RAIN_ON; needs_arg = 0; }
    else if (strcmp(kind_str, "rain_off") == 0) { skind = SIM_SCEN_RAIN_OFF; needs_arg = 0; }
    else if (strcmp(kind_str, "event_on") == 0) { skind = SIM_SCEN_EVENT_ON; needs_arg = 1; }
    else if (strcmp(kind_str, "event_off") == 0) { skind = SIM_SCEN_EVENT_OFF; needs_arg = 1; }
    else if (strcmp(kind_str, "block_edge") == 0) { skind = SIM_SCEN_BLOCK_EDGE; needs_arg = 3; }
    else if (strcmp(kind_str, "unblock_edge") == 0) { skind = SIM_SCEN_UNBLOCK_EDGE; needs_arg = 3; }
    else if (strcmp(kind_str, "breakdown") == 0) { skind = SIM_SCEN_BREAKDOWN; needs_arg = 2; }
    else if (strcmp(kind_str, "repair") == 0) { skind = SIM_SCEN_REPAIR; needs_arg = 2; }
    else {
        cJSON_Delete(root);
        return STATUS_ERR_INVALID;
    }

    int arg = 0;
    Status st = STATUS_OK;
    if (needs_arg == 1) {
        int present = 0;
        int n_stops = (int)network_stop_count(net);
        st = json_get_strict_int(root, "stop", 0, n_stops - 1, &present, &arg);
        if (st != STATUS_OK || !present) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
    } else if (needs_arg == 2) {
        int present = 0;
        int n_buses = (int)sim_bus_count(sim);
        st = json_get_strict_int(root, "bus", 0, n_buses - 1, &present, &arg);
        if (st != STATUS_OK || !present) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
    } else if (needs_arg == 3) {
        int has_edge = 0, edge_id = -1;
        int has_route = 0, route_id = -1;
        int has_leg = 0, leg_idx = -1;
        int n_edges = (int)graph_edge_count(g);
        int n_routes = (int)network_route_count(net);

        st = json_get_strict_int(root, "edge", 0, n_edges - 1, &has_edge, &edge_id);
        if (st == STATUS_OK) {
            st = json_get_strict_int(root, "route", 0, n_routes - 1, &has_route, &route_id);
        }
        if (st == STATUS_OK && has_route) {
            int n_legs = (int)network_route_stop_count(net, (size_t)route_id);
            st = json_get_strict_int(root, "leg", 0, n_legs - 1, &has_leg, &leg_idx);
        } else if (st == STATUS_OK) {
            st = json_get_strict_int(root, "leg", 0, 100000, &has_leg, &leg_idx);
        }

        if (st != STATUS_OK) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        if (has_edge && !has_route && !has_leg) {
            arg = edge_id;
        } else if (!has_edge && has_route && has_leg) {
            const PathResult *p = network_leg_path(net, (size_t)route_id, (size_t)leg_idx);
            if (!p || !p->found || p->edge_count == 0 || !p->edges) {
                cJSON_Delete(root);
                return STATUS_ERR_EMPTY;
            }
            arg = p->edges[0];
        } else {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
    }

    double t_min = 0.0;
    st = app_schedule_scenario(ctx, skind, arg, &t_min);
    if (st != STATUS_OK) {
        cJSON_Delete(root);
        return st;
    }

    cJSON *resp = cJSON_CreateObject();
    if (!resp) {
        cJSON_Delete(root);
        return STATUS_ERR_NOMEM;
    }
    cJSON_AddBoolToObject(resp, "scheduled", 1);
    cJSON_AddNumberToObject(resp, "time_min", t_min);
    cJSON_AddStringToObject(resp, "kind", kind_str);
    cJSON_Delete(root);
    return print_and_free(resp, out);
}

Status api_json_handle_allocate(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;

    const NetworkModel *net = app_network(ctx);
    const Sim *sim = app_sim_const(ctx);
    if (!net || !sim) return STATUS_ERR_NULL;

    cJSON *root = parse_json_object_strict(body);
    if (!root) return STATUS_ERR_INVALID;

    cJSON *j_mm = cJSON_GetObjectItemCaseSensitive(root, "manual_move");
    cJSON *j_pol = cJSON_GetObjectItemCaseSensitive(root, "policy");

    if (j_mm != NULL) {
        if (j_pol != NULL || !cJSON_IsObject(j_mm)) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        int has_bus = 0, bus_id = -1, has_rt = 0, to_route = -1;
        int n_buses = (int)sim_bus_count(sim);
        int n_routes = (int)network_route_count(net);
        Status st = json_get_strict_int(j_mm, "bus", 0, n_buses - 1, &has_bus, &bus_id);
        if (st == STATUS_OK) {
            st = json_get_strict_int(j_mm, "to_route", -1, n_routes - 1, &has_rt, &to_route);
        }
        cJSON_Delete(root);
        if (st != STATUS_OK || !has_bus || !has_rt) return STATUS_ERR_INVALID;

        st = app_manual_move(ctx, bus_id, to_route);
        if (st != STATUS_OK) return st;

        cJSON *resp = cJSON_CreateObject();
        cJSON *moved = cJSON_CreateObject();
        if (!resp || !moved) {
            cJSON_Delete(resp);
            cJSON_Delete(moved);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(moved, "bus", (double)bus_id);
        cJSON_AddNumberToObject(moved, "to_route", (double)to_route);
        cJSON_AddItemToObject(resp, "moved", moved);
        return print_and_free(resp, out);
    }

    if (!cJSON_IsString(j_pol) || !j_pol->valuestring) {
        cJSON_Delete(root);
        return STATUS_ERR_INVALID;
    }

    SimPolicy pol = SIM_POLICY_FIXED_EQUAL;
    const char *ps = j_pol->valuestring;
    if (strcmp(ps, "equal") == 0 || strcmp(ps, "fixed_equal") == 0 || strcmp(ps, "fixed-equal") == 0) {
        pol = SIM_POLICY_FIXED_EQUAL;
    } else if (strcmp(ps, "proportional") == 0 || strcmp(ps, "fixed_proportional") == 0 || strcmp(ps, "fixed-prop") == 0) {
        pol = SIM_POLICY_FIXED_PROPORTIONAL;
    } else if (strcmp(ps, "greedy_spec") == 0 || strcmp(ps, "greedy-spec") == 0) {
        pol = SIM_POLICY_GREEDY_SPEC;
    } else if (!strcmp(ps, "greedy_queue")) {
        pol = SIM_POLICY_GREEDY_QUEUE;
    } else if (strcmp(ps, "greedy_marginal") == 0 || strcmp(ps, "greedy-marginal") == 0) {
        pol = SIM_POLICY_GREEDY_MARGINAL;
    } else {
        cJSON_Delete(root);
        return STATUS_ERR_INVALID;
    }

    const char *pred_name = NULL;
    char pred_buf[32];
    pred_buf[0] = '\0';
    cJSON *j_pred = cJSON_GetObjectItemCaseSensitive(root, "predictor");
    if (j_pred != NULL) {
        if (!cJSON_IsString(j_pred) || !j_pred->valuestring ||
            strlen(j_pred->valuestring) >= sizeof(pred_buf)) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        snprintf(pred_buf, sizeof(pred_buf), "%s", j_pred->valuestring);
        pred_name = pred_buf;
    }

    int force = 0;
    cJSON *j_force = cJSON_GetObjectItemCaseSensitive(root, "force");
    if (j_force != NULL) {
        if (!cJSON_IsBool(j_force)) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        force = cJSON_IsTrue(j_force) ? 1 : 0;
    }
    cJSON_Delete(root);

    size_t moves = 0;
    Status st = app_set_allocation(ctx, pol, pred_name, force, &moves);
    if (st != STATUS_OK) return st;

    cJSON *resp = cJSON_CreateObject();
    cJSON *dec = cJSON_CreateObject();
    cJSON *counts = cJSON_CreateArray();
    if (!resp || !dec || !counts) {
        cJSON_Delete(resp);
        cJSON_Delete(dec);
        cJSON_Delete(counts);
        return STATUS_ERR_NOMEM;
    }

    cJSON_AddStringToObject(resp, "policy", policy_str(pol));
    cJSON_AddBoolToObject(dec, "forced", force);
    cJSON_AddNumberToObject(dec, "moves_applied", (double)moves);
    cJSON_AddItemToObject(resp, "decision", dec);

    size_t nr = network_route_count(net);
    for (size_t r = 0; r < nr; r++) {
        cJSON_AddItemToArray(counts, cJSON_CreateNumber((double)sim_route_bus_count(sim, r)));
    }
    cJSON_AddItemToObject(resp, "counts", counts);
    return print_and_free(resp, out);
}

Status api_json_handle_inject(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;

    const NetworkModel *net = app_network(ctx);
    if (!net) return STATUS_ERR_NULL;

    cJSON *root = parse_json_object_strict(body);
    if (!root) return STATUS_ERR_INVALID;

    int n_stops = (int)network_stop_count(net);
    int has_stop = 0, stop_idx = 0;
    int has_count = 0, count = 0;
    int has_ride = 0, ride = 0;

    Status st = json_get_strict_int(root, "stop", 0, n_stops - 1, &has_stop, &stop_idx);
    if (st == STATUS_OK) {
        st = json_get_strict_int(root, "count", 1, 500, &has_count, &count);
    }
    if (st == STATUS_OK) {
        st = json_get_strict_int(root, "ride", 0, 10000, &has_ride, &ride);
    }
    cJSON_Delete(root);
    if (st != STATUS_OK || !has_stop || !has_count) return STATUS_ERR_INVALID;

    double time_s = 0.0;
    st = app_inject(ctx, (size_t)stop_idx, count, has_ride ? ride : 0, &time_s);
    if (st != STATUS_OK) return st;

    cJSON *resp = cJSON_CreateObject();
    if (!resp) return STATUS_ERR_NOMEM;
    cJSON_AddNumberToObject(resp, "stop", (double)stop_idx);
    cJSON_AddNumberToObject(resp, "count", (double)count);
    cJSON_AddNumberToObject(resp, "time_s", time_s);
    return print_and_free(resp, out);
}

static cJSON *build_path_algo_json(const Graph *g, int src_node, int dst_node,
                                   SearchAlgo algo, CostMode mode, size_t *explored_out) {
    PathResult pr;
    path_result_init(&pr);
    if (find_path(g, src_node, dst_node, algo, mode, &pr) != STATUS_OK) {
        path_result_free(&pr);
        return NULL;
    }

    if (explored_out) *explored_out = pr.nodes_explored;

    cJSON *obj = cJSON_CreateObject();
    cJSON *parr = cJSON_CreateArray();
    if (!obj || !parr) {
        cJSON_Delete(obj);
        cJSON_Delete(parr);
        path_result_free(&pr);
        return NULL;
    }

    cJSON_AddBoolToObject(obj, "found", pr.found ? 1 : 0);
    cJSON_AddNumberToObject(obj, "time_s", pr.found ? sanitize_double(pr.total_time_s) : 0.0);
    cJSON_AddNumberToObject(obj, "length_m", pr.found ? sanitize_double(pr.total_length_m) : 0.0);
    cJSON_AddNumberToObject(obj, "nodes_explored", (double)pr.nodes_explored);
    cJSON_AddNumberToObject(obj, "time_static_s", path_time_s(g, &pr, COST_STATIC));
    cJSON_AddNumberToObject(obj, "time_traffic_s", path_time_s(g, &pr, COST_TRAFFIC));

    if (pr.found && pr.nodes) {
        for (size_t i = 0; i < pr.node_count; i++) {
            const GraphNode *gn = graph_node(g, pr.nodes[i]);
            if (!gn) continue;
            cJSON *pt = cJSON_CreateArray();
            if (!pt) {
                cJSON_Delete(parr);
                cJSON_Delete(obj);
                path_result_free(&pr);
                return NULL;
            }
            cJSON_AddItemToArray(pt, cJSON_CreateNumber(gn->lat));
            cJSON_AddItemToArray(pt, cJSON_CreateNumber(gn->lng));
            cJSON_AddItemToArray(parr, pt);
        }
    }

    path_result_free(&pr);
    cJSON_AddItemToObject(obj, "path", parr);
    return obj;
}

Status api_json_handle_route_optimize(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;

    const Graph *g = app_graph(ctx);
    size_t n_stops = 0;
    const DemandStop *stops = app_stops(ctx, &n_stops);
    if (!g || !stops) return STATUS_ERR_NULL;

    cJSON *root = parse_json_object_strict(body);
    if (!root) return STATUS_ERR_INVALID;

    int has_from = 0, from_stop = 0;
    int has_to = 0, to_stop = 0;
    Status st = json_get_strict_int(root, "from_stop", 0, (int)n_stops - 1, &has_from, &from_stop);
    if (st == STATUS_OK) {
        st = json_get_strict_int(root, "to_stop", 0, (int)n_stops - 1, &has_to, &to_stop);
    }
    if (st != STATUS_OK || !has_from || !has_to) {
        cJSON_Delete(root);
        return STATUS_ERR_INVALID;
    }

    int want_astar = 1, want_dijk = 1;
    cJSON *j_algo = cJSON_GetObjectItemCaseSensitive(root, "algo");
    if (j_algo != NULL) {
        if (!cJSON_IsString(j_algo) || !j_algo->valuestring) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        const char *as = j_algo->valuestring;
        if (strcmp(as, "astar") == 0) { want_astar = 1; want_dijk = 0; }
        else if (strcmp(as, "dijkstra") == 0) { want_astar = 0; want_dijk = 1; }
        else if (strcmp(as, "both") == 0) { want_astar = 1; want_dijk = 1; }
        else {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
    }

    CostMode mode = COST_TRAFFIC;
    const char *mode_str = "traffic";
    cJSON *j_mode = cJSON_GetObjectItemCaseSensitive(root, "mode");
    if (j_mode != NULL) {
        if (!cJSON_IsString(j_mode) || !j_mode->valuestring) {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
        if (strcmp(j_mode->valuestring, "traffic") == 0) {
            mode = COST_TRAFFIC;
            mode_str = "traffic";
        } else if (strcmp(j_mode->valuestring, "static") == 0) {
            mode = COST_STATIC;
            mode_str = "static";
        } else {
            cJSON_Delete(root);
            return STATUS_ERR_INVALID;
        }
    }
    cJSON_Delete(root);

    int src_node = stops[from_stop].node;
    int dst_node = stops[to_stop].node;

    cJSON *resp = cJSON_CreateObject();
    if (!resp) return STATUS_ERR_NOMEM;
    cJSON_AddStringToObject(resp, "mode", mode_str);

    size_t a_exp = 0, d_exp = 0;
    if (want_astar) {
        cJSON *aobj = build_path_algo_json(g, src_node, dst_node, SEARCH_ASTAR, mode, &a_exp);
        if (!aobj) {
            cJSON_Delete(resp);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddItemToObject(resp, "astar", aobj);
    }
    if (want_dijk) {
        cJSON *dobj = build_path_algo_json(g, src_node, dst_node, SEARCH_DIJKSTRA, mode, &d_exp);
        if (!dobj) {
            cJSON_Delete(resp);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddItemToObject(resp, "dijkstra", dobj);
    }
    if (want_astar && want_dijk) {
        double ratio = (d_exp > 0) ? ((double)a_exp / (double)d_exp) : 0.0;
        cJSON_AddNumberToObject(resp, "nodes_ratio", ratio);
    }

    char *printed = NULL;
    st = print_and_free(resp, &printed);
    if (st != STATUS_OK) return st;

    st = app_set_last_optimize(ctx, printed);
    if (st != STATUS_OK) {
        free(printed);
        return st;
    }
    *out = printed;
    return STATUS_OK;
}

Status api_json_handle_undo(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;

    if (body) {
        const char *p = body;
        while (*p != '\0' && isspace((unsigned char)*p)) p++;
        if (*p != '\0') {
            cJSON *obj = parse_json_object_strict(body);
            if (!obj) return STATUS_ERR_INVALID;
            cJSON_Delete(obj);
        }
    }

    char desc[128];
    desc[0] = '\0';
    size_t hsz = 0;
    Status st = app_undo(ctx, desc, sizeof(desc), &hsz);
    if (st != STATUS_OK) return st;

    cJSON *resp = cJSON_CreateObject();
    if (!resp) return STATUS_ERR_NOMEM;
    cJSON_AddStringToObject(resp, "undone", desc);
    cJSON_AddNumberToObject(resp, "history_size", (double)hsz);
    cJSON_AddNumberToObject(resp, "geometry_version", (double)app_geometry_version(ctx));
    return print_and_free(resp, out);
}


/* Crowd endpoints. Callers hold the application lock. */
static const char *const ride_names[] = {"uniform","short","long","hub","fixed"};

static int ride_number(const cJSON *value) {
    if (cJSON_IsString(value))
        for (int p = 0; p <= SIM_RIDE_FIXED; p++)
            if (strcmp(value->valuestring, ride_names[p]) == 0) return p;
    return -1;
}

static int number_in(const cJSON *item, double lo, double hi) {
    return cJSON_IsNumber(item) && item->valuedouble >= lo && item->valuedouble <= hi;
}

static int required_int(const cJSON *obj, const char *key, int lo, int hi, int *value) {
    int present = 0;
    return json_get_strict_int(obj,key,lo,hi,&present,value) == STATUS_OK && present;
}

static Status action_ok(Status st, char **out) {
    if (st != STATUS_OK) return st;
    cJSON *obj = cJSON_CreateObject();
    cJSON_AddBoolToObject(obj,"ok",1);
    return print_and_free(obj,out);
}

Status api_json_multiplier(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;
    cJSON *obj = parse_json_object_strict(body);
    cJSON *all = cJSON_GetObjectItemCaseSensitive(obj,"all");
    cJSON *mult = cJSON_GetObjectItemCaseSensitive(obj,"mult");
    Status st = STATUS_ERR_INVALID;
    int stop;
    if (all) {
        if (!mult && !cJSON_GetObjectItemCaseSensitive(obj,"stop") && number_in(all,0,10))
            st = sim_set_all_multipliers(app_sim(ctx),all->valuedouble);
    } else if (number_in(mult,0,10) && required_int(obj,"stop",0,INT_MAX,&stop))
        st = sim_set_stop_multiplier(app_sim(ctx),(size_t)stop,mult->valuedouble);
    cJSON_Delete(obj);
    return action_ok(st,out);
}

Status api_json_ride(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;
    cJSON *obj = parse_json_object_strict(body);
    int p = ride_number(cJSON_GetObjectItemCaseSensitive(obj,"pattern"));
    int fixed = 1, present = 0;
    Status st = json_get_strict_int(obj,"fixed",1,INT_MAX,&present,&fixed);
    if (p == SIM_RIDE_FIXED && !present) st = STATUS_ERR_INVALID;
    if (st == STATUS_OK) st = sim_set_ride_pattern(app_sim(ctx),p,fixed);
    cJSON_Delete(obj);
    return action_ok(st,out);
}

static void add_recommendation(cJSON *obj, const char *key, int k) {
    if (k > 0) cJSON_AddNumberToObject(obj,key,k);
    else cJSON_AddNullToObject(obj,key);
}

static Status drill_pattern_json(NetworkModel *net, DrillConfig *c, const DrillInject *inj,
                                 size_t n, int max_k, double target, cJSON *patterns, int *best) {
    DrillResult results[12];
    Status st = drill_sweep(net,c,inj,n,1,max_k,results);
    if (st != STATUS_OK) return st;
    *best = drill_recommend(results,(size_t)max_k,target);
    size_t ns = network_stop_count(net);
    size_t *alight = calloc(ns,sizeof(*alight));
    if (!alight) return STATUS_ERR_NOMEM;
    DrillResult selected;
    st = drill_run(net,c,inj,n,*best > 0 ? *best : max_k,&selected,alight);
    if (st != STATUS_OK) { free(alight); return st; }
    cJSON *obj = cJSON_CreateObject();
    cJSON_AddItemToArray(patterns,obj);
    cJSON_AddStringToObject(obj,"pattern",ride_names[c->ride_pattern]);
    cJSON *rows = cJSON_AddArrayToObject(obj,"results");
    for (int i=0;i<max_k;i++) {
        const DrillResult *r = &results[i];
        cJSON *row = cJSON_CreateObject();
        cJSON_AddItemToArray(rows,row);
        cJSON_AddNumberToObject(row,"buses",r->buses);
        cJSON_AddBoolToObject(row,"cleared",r->cleared);
        cJSON_AddNumberToObject(row,"board_clear_min",r->board_clear_min);
        cJSON_AddNumberToObject(row,"delivered_min",r->delivered_min);
        cJSON_AddNumberToObject(row,"mean_wait_s",r->mean_wait_s);
        cJSON_AddNumberToObject(row,"max_wait_s",r->max_wait_s);
        cJSON_AddNumberToObject(row,"full_bus_events",(double)r->full_bus_events);
        cJSON_AddNumberToObject(row,"still_waiting",(double)r->still_waiting);
    }
    add_recommendation(obj,"recommended_buses",*best);
    cJSON *dest = cJSON_AddArrayToObject(obj,"alight_by_stop");
    for (size_t i=0;i<ns;i++) cJSON_AddItemToArray(dest,cJSON_CreateNumber((double)alight[i]));
    free(alight);
    return STATUS_OK;
}

Status api_json_drill(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;
    cJSON *req = parse_json_object_strict(body);
    if (!req) return STATUS_ERR_INVALID;
    NetworkModel *net = (NetworkModel *)app_network(ctx);
    DrillConfig c;
    drill_config_default(&c);
    const SimConfig *live = app_sim_config(ctx);
    c.dwell_s = live->dwell_s;
    c.per_pax_s = live->per_pax_s;
    c.day_type = live->day_type;
    c.rain = sim_rain_active(app_sim(ctx));
    int start = (int)(15 * ceil(sim_now_min(app_sim(ctx))/15));
    int horizon = 240, max_k = 8, stop, count;
    double target = 30;
    int ids[4] = {SIM_RIDE_SHORT,SIM_RIDE_UNIFORM,SIM_RIDE_LONG};
    int np = 3;
    Status st = STATUS_ERR_INVALID;
    DrillInject *inj = NULL;
    cJSON *root = NULL;
    cJSON *scope = cJSON_GetObjectItemCaseSensitive(req,"scope");
    cJSON *background = cJSON_GetObjectItemCaseSensitive(req,"background");
    cJSON *patterns = cJSON_GetObjectItemCaseSensitive(req,"patterns");
    cJSON *deadline = cJSON_GetObjectItemCaseSensitive(req,"target_clear_min");
    if (!required_int(req,"stop",0,(int)network_stop_count(net)-1,&stop) ||
        !required_int(req,"count",1,5000,&count) ||
        json_get_strict_int(req,"start_min",0,1425,NULL,&start) != STATUS_OK ||
        json_get_strict_int(req,"capacity",1,INT_MAX,NULL,&c.capacity) != STATUS_OK ||
        json_get_strict_int(req,"horizon_min",30,360,NULL,&horizon) != STATUS_OK ||
        json_get_strict_int(req,"max_buses",1,12,NULL,&max_k) != STATUS_OK ||
        (background && !cJSON_IsBool(background)) ||
        (deadline && !number_in(deadline,0,DBL_MAX)) ||
        (scope && (!cJSON_IsString(scope) || (strcmp(scope->valuestring,"stop") &&
                                              strcmp(scope->valuestring,"route"))))) goto done;
    if (patterns) {
        np = cJSON_GetArraySize(patterns);
        if (!cJSON_IsArray(patterns) || np < 1 || np > 4) goto done;
        for (int i=0;i<np;i++) {
            ids[i] = ride_number(cJSON_GetArrayItem(patterns,i));
            if (ids[i]<0 || ids[i]>SIM_RIDE_HUB) goto done;
            for (int j=0;j<i;j++) if (ids[j]==ids[i]) goto done;
        }
    }
    c.start_min = start;
    c.horizon_min = horizon;
    c.background_arrivals = cJSON_IsTrue(background);
    if (deadline) target = deadline->valuedouble;
    c.target_route = network_stop_route(net,(size_t)stop);
    size_t route = (size_t)c.target_route;
    size_t n = scope && !strcmp(scope->valuestring,"route") ? network_route_stop_count(net,route) : 1;
    inj = calloc(n,sizeof(*inj));
    root = cJSON_CreateObject();
    if (!inj || !root) { st=STATUS_ERR_NOMEM; goto done; }
    for (size_t i=0;i<n;i++) {
        inj[i].stop = n==1 ? (size_t)stop : (size_t)network_route_stop(net,route,i);
        inj[i].count = count;
    }
    cJSON_AddNumberToObject(root,"route",c.target_route);
    cJSON_AddStringToObject(root,"route_name",network_route_name(net,route));
    cJSON_AddNumberToObject(root,"crowd_total",(double)n * count);
    cJSON_AddStringToObject(root,"assumptions",c.background_arrivals ?
        "Current roads, fixed fleet, time spacing, zero travel noise. Counts include background passengers." :
        "Current roads, fixed fleet, time spacing, zero travel noise. Only injected passengers are counted.");
    cJSON *rows = cJSON_AddArrayToObject(root,"patterns");
    int recommended[4] = {-1,-1,-1,-1};
    for (int i=0;i<np;i++) {
        c.ride_pattern = ids[i];
        st = drill_pattern_json(net,&c,inj,n,max_k,target,rows,&recommended[ids[i]]);
        if (st != STATUS_OK) goto done;
    }
    cJSON_AddStringToObject(root,"best_case","short");
    cJSON_AddStringToObject(root,"worst_case","long");
    add_recommendation(root,"recommended_best",recommended[SIM_RIDE_SHORT]);
    add_recommendation(root,"recommended_worst",recommended[SIM_RIDE_LONG]);
    st = print_and_free(root,out);
    root = NULL;
done:
    free(inj);
    cJSON_Delete(req);
    cJSON_Delete(root);
    return st;
}

typedef struct NearbyEdge { int id; double lat,lng,dist; } NearbyEdge;
static int nearby_cmp(const void *a, const void *b) {
    const NearbyEdge *x=a, *y=b;
    if (x->dist != y->dist) return x->dist < y->dist ? -1 : 1;
    return (x->id > y->id) - (x->id < y->id);
}

Status api_json_edges_near(const AppCtx *ctx, double lat, double lng, double radius, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    if (!(lat>=-90 && lat<=90 && lng>=-180 && lng<=180 && radius>=10 && radius<=500))
        return STATUS_ERR_INVALID;
    const Graph *g = app_graph(ctx);
    size_t cap = graph_edge_count(g);
    int *ids = calloc(cap+1,sizeof(*ids));
    if (!ids) return STATUS_ERR_NOMEM;
    size_t n = graph_find_edges_near(g,lat,lng,radius,ids,cap);
    NearbyEdge *near = calloc(n+1,sizeof(*near));
    if (!near) { free(ids); return STATUS_ERR_NOMEM; }
    for (size_t i=0;i<n;i++) {
        const Edge *e = graph_edge(g,ids[i]);
        const GraphNode *a=graph_node(g,e->from), *b=graph_node(g,e->to);
        double y=(a->lat+b->lat)/2, x=(a->lng+b->lng)/2;
        near[i]=(NearbyEdge){ids[i],y,x,graph_haversine_m(lat,lng,y,x)};
    }
    free(ids);
    qsort(near,n,sizeof(*near),nearby_cmp);
    cJSON *root=cJSON_CreateObject(), *arr=cJSON_AddArrayToObject(root,"edges");
    for (size_t i=0;i<n && i<5;i++) {
        const Edge *e=graph_edge(g,near[i].id);
        const EdgeMeta *meta=graph_edge_meta(g,near[i].id);
        cJSON *row=cJSON_CreateObject();
        cJSON_AddItemToArray(arr,row);
        cJSON_AddNumberToObject(row,"edge",near[i].id);
        cJSON_AddNumberToObject(row,"from",e->from);
        cJSON_AddNumberToObject(row,"to",e->to);
        cJSON_AddStringToObject(row,"road",meta->road_name);
        cJSON_AddNumberToObject(row,"class",meta->road_class);
        cJSON_AddNumberToObject(row,"length_m",e->length_m);
        cJSON_AddBoolToObject(row,"blocked",e->blocked);
        cJSON_AddNumberToObject(row,"factor",e->traffic_factor);
        cJSON_AddNumberToObject(row,"lat",near[i].lat);
        cJSON_AddNumberToObject(row,"lng",near[i].lng);
    }
    free(near);
    return print_and_free(root,out);
}

Status api_json_flow(AppCtx *ctx, int stop, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out=NULL;
    Sim *s=app_sim(ctx);
    SimStopFlow flow;
    Status st=sim_stop_flow(s,(size_t)stop,&flow);
    if (st!=STATUS_OK) return st;
    cJSON *root=cJSON_CreateObject();
    cJSON_AddNumberToObject(root,"boarded",(double)flow.boarded);
    cJSON_AddNumberToObject(root,"alighted",(double)flow.alighted);
    cJSON_AddNumberToObject(root,"waiting",(double)flow.waiting);
    cJSON_AddNumberToObject(root,"oldest_wait_s",flow.oldest_wait_s);
    cJSON *rows=cJSON_AddArrayToObject(root,"destinations");
    const NetworkModel *net=app_network(ctx);
    size_t route=(size_t)network_stop_route(net,(size_t)stop);
    struct Destination { size_t stop, count; } top[10];
    size_t n=0;
    for (size_t i=0;i<network_route_stop_count(net,route);i++) {
        size_t dest=(size_t)network_route_stop(net,route,i);
        size_t count=sim_od_count(s,(size_t)stop,dest);
        if (!count) continue;
        size_t j=n;
        while (j && top[j-1].count<count) {
            if (j<10) top[j]=top[j-1];
            j--;
        }
        if (j<10) top[j]=(struct Destination){dest,count};
        if (n<10) n++;
    }
    for (size_t i=0;i<n;i++) {
        cJSON *row=cJSON_CreateObject();
        cJSON_AddItemToArray(rows,row);
        cJSON_AddNumberToObject(row,"stop",(double)top[i].stop);
        cJSON_AddStringToObject(row,"name",network_stop(net,top[i].stop)->name);
        cJSON_AddNumberToObject(row,"count",(double)top[i].count);
    }
    return print_and_free(root,out);
}

Status api_json_od(AppCtx *ctx, int route, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out=NULL;
    const NetworkModel *net=app_network(ctx);
    if ((size_t)route>=network_route_count(net)) return STATUS_ERR_INVALID;
    size_t r=(size_t)route, n=network_route_stop_count(net,r);
    cJSON *root=cJSON_CreateObject(), *stops=cJSON_AddArrayToObject(root,"stops");
    cJSON *matrix=cJSON_AddArrayToObject(root,"matrix");
    for (size_t i=0;i<n;i++) {
        int from=network_route_stop(net,r,i);
        cJSON_AddItemToArray(stops,cJSON_CreateNumber(from));
        cJSON *row=cJSON_CreateArray();
        cJSON_AddItemToArray(matrix,row);
        for (size_t j=0;j<n;j++) {
            size_t to=(size_t)network_route_stop(net,r,j);
            size_t count=sim_od_count(app_sim(ctx),(size_t)from,to);
            cJSON_AddItemToArray(row,cJSON_CreateNumber((double)count));
        }
    }
    return print_and_free(root,out);
}

Status api_json_series(AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    const Sim *s=app_sim_const(ctx);
    cJSON *root=cJSON_CreateObject(), *points=cJSON_AddArrayToObject(root,"points");
    cJSON *routes=cJSON_AddArrayToObject(root,"routes");
    size_t count=sim_series_count(s);
    for (size_t i=0;i<count;i++) {
        SimSeriesPoint p;
        sim_series_point(s,i,&p);
        cJSON *row=cJSON_CreateObject();
        cJSON_AddItemToArray(points,row);
        cJSON_AddNumberToObject(row,"t_min",p.t_min);
        cJSON_AddNumberToObject(row,"arrived",(double)p.arrived);
        cJSON_AddNumberToObject(row,"boarded",(double)p.boarded);
        cJSON_AddNumberToObject(row,"waiting",(double)p.waiting);
        cJSON_AddNumberToObject(row,"mean_wait_boarded_s",p.mean_wait_boarded_s);
        cJSON_AddNumberToObject(row,"full_bus_events",(double)p.full_bus_events);
        cJSON_AddNumberToObject(row,"buses_running",p.buses_running);
    }
    for (size_t r=0;r<network_route_count(app_network(ctx));r++) {
        cJSON *route=cJSON_CreateObject();
        cJSON_AddItemToArray(routes,route);
        cJSON_AddNumberToObject(route,"route",(double)r);
        cJSON *rows=cJSON_AddArrayToObject(route,"points");
        for (size_t i=0;i<count;i++) {
            SimSeriesPoint p;
            size_t boarded;
            double mean;
            sim_series_point(s,i,&p);
            sim_series_route(s,i,r,&boarded,&mean);
            cJSON *row=cJSON_CreateObject();
            cJSON_AddItemToArray(rows,row);
            cJSON_AddNumberToObject(row,"t_min",p.t_min);
            cJSON_AddNumberToObject(row,"boarded",(double)boarded);
            cJSON_AddNumberToObject(row,"mean_wait_s",mean);
        }
    }
    return print_and_free(root,out);
}

/* Each HTTP server owns its list and releases it on reset and shutdown. */
struct ApiBlock {
    struct ApiBlock *next;
    int id, edge;
    double since, until, original_until;
    cJSON *details;
};

void api_blocks_reset(ApiBlockTable *table) {
    if (!table) return;
    while (table->head) {
        ApiBlock *entry=table->head;
        table->head=entry->next;
        cJSON_Delete(entry->details);
        free(entry);
    }
    table->last_id=0;
}

static Status block_impact(AppCtx *ctx,int edge,cJSON *rows) {
    const NetworkModel *net=app_network(ctx);
    Graph *g=app_graph_mut(ctx);
    int saved=graph_edge(g,edge)->blocked;
    for (size_t r=0;r<network_route_count(net);r++) {
        for (size_t k=0;k<network_route_stop_count(net,r);k++) {
            const PathResult *p=network_leg_path(net,r,k);
            if (!p || !p->found) continue;
            size_t i=0;
            while (i<p->edge_count && p->edges[i]!=edge) i++;
            if (i==p->edge_count) continue;
            double old=network_leg_time_s(net,r,k,COST_TRAFFIC);
            PathResult alt={0};
            graph_set_blocked(g,edge,1);
            Status st=find_path(g,p->nodes[0],p->nodes[p->node_count-1],SEARCH_ASTAR,COST_TRAFFIC,&alt);
            graph_set_blocked(g,edge,saved);
            if (st!=STATUS_OK) { path_result_free(&alt); return st; }
            cJSON *row=cJSON_CreateObject();
            cJSON_AddItemToArray(rows,row);
            cJSON_AddNumberToObject(row,"route",(double)r);
            cJSON_AddNumberToObject(row,"leg",(double)k);
            cJSON_AddNumberToObject(row,"old_time_s",old);
            cJSON_AddNumberToObject(row,"new_time_s",alt.found ? alt.total_time_s : -1);
            if (alt.found && old>=0) cJSON_AddNumberToObject(row,"delta_s",alt.total_time_s-old);
            else cJSON_AddNullToObject(row,"delta_s");
            cJSON_AddBoolToObject(row,"found",alt.found);
            cJSON_AddNumberToObject(row,"nodes_explored",(double)alt.nodes_explored);
            path_result_free(&alt);
        }
    }
    return STATUS_OK;
}

static void add_until(cJSON *obj,const char *name,double until) {
    if (until>=0) cJSON_AddNumberToObject(obj,name,until);
    else cJSON_AddNullToObject(obj,name);
}

Status api_json_blocks(AppCtx *ctx,ApiBlockTable *table,char **out) {
    if (!ctx || !table || !out) return STATUS_ERR_NULL;
    double now=sim_now_min(app_sim(ctx));
    cJSON *root=cJSON_CreateObject(), *rows=cJSON_AddArrayToObject(root,"blocks");
    for (ApiBlock *b=table->head;b;b=b->next) {
        if (b->until>=0 && now>=b->until) continue;
        cJSON *row=cJSON_Duplicate(b->details,1);
        if (!row) { cJSON_Delete(root); return STATUS_ERR_NOMEM; }
        cJSON_AddItemToArray(rows,row);
        cJSON_AddNumberToObject(row,"since",b->since);
        add_until(row,"until",b->until);
        int active=now>=b->since && graph_edge(app_graph(ctx),b->edge)->blocked;
        cJSON_AddStringToObject(row,"status",active ? "active" : "scheduled");
    }
    return print_and_free(root,out);
}

Status api_json_block_action(AppCtx *ctx, ApiBlockTable *table,int clear,const char *body,char **out) {
    if (!ctx || !table || !body || !out) return STATUS_ERR_NULL;
    *out=NULL;
    cJSON *req=parse_json_object_strict(body);
    if (!req) return STATUS_ERR_INVALID;
    Status st=STATUS_ERR_INVALID;
    const SimConfig *cfg=app_sim_config(ctx);
    double now=sim_now_min(app_sim(ctx)), since=ceil(now/cfg->slice_min)*cfg->slice_min;
    ApiBlock *entry=NULL;
    if (since>=cfg->end_min) { st=STATUS_ERR_EMPTY; goto done; }
    if (clear) {
        int id;
        if (!required_int(req,"block_id",1,INT_MAX,&id)) goto done;
        ApiBlock *b=table->head;
        while (b && b->id!=id) b=b->next;
        if (!b || (b->until>=0 && b->until<=now)) { st=STATUS_ERR_NOT_FOUND; goto done; }
        st=app_schedule_scenario(ctx,SIM_SCEN_UNBLOCK_EDGE,b->edge,&since);
        if (st==STATUS_OK) {
            b->until=since;
            cJSON *res=cJSON_CreateObject();
            cJSON_AddNumberToObject(res,"block_id",id);
            cJSON_AddNumberToObject(res,"scheduled_min",since);
            st=print_and_free(res,out);
        }
        goto done;
    }
    int edge;
    cJSON *reason=cJSON_GetObjectItemCaseSensitive(req,"reason");
    cJSON *text=cJSON_GetObjectItemCaseSensitive(req,"text");
    cJSON *duration=cJSON_GetObjectItemCaseSensitive(req,"duration_min");
    if (!required_int(req,"edge",0,(int)graph_edge_count(app_graph(ctx))-1,&edge) ||
        !cJSON_IsString(reason) || (text && !cJSON_IsString(text)) ||
        (duration && (!number_in(duration,0,DBL_MAX) || duration->valuedouble==0))) goto done;
    const char *why=reason->valuestring;
    if (strcmp(why,"flood") && strcmp(why,"construction") && strcmp(why,"accident") && strcmp(why,"other")) goto done;
    for (ApiBlock *b=table->head;b;b=b->next) {
        if (b->edge==edge && (b->until<0 || b->until>now || b->original_until>now)) {
            st=STATUS_ERR_EMPTY; goto done;
        }
    }
    entry=calloc(1,sizeof(*entry));
    if (!entry) { st=STATUS_ERR_NOMEM; goto done; }
    if (table->last_id==INT_MAX) { st=STATUS_ERR_EMPTY; goto done; }
    entry->edge=edge;
    entry->id=table->last_id+1;
    entry->since=since;
    entry->until=-1;
    if (duration) {
        double end=ceil((since+duration->valuedouble)/cfg->slice_min)*cfg->slice_min;
        if (end<cfg->end_min) entry->until=end;
    }
    entry->original_until=entry->until;
    cJSON *obj=cJSON_CreateObject();
    entry->details=obj;
    cJSON_AddNumberToObject(obj,"block_id",entry->id);
    cJSON_AddNumberToObject(obj,"scheduled_min",since);
    add_until(obj,"until_min",entry->until);
    cJSON_AddNumberToObject(obj,"edge",edge);
    cJSON_AddStringToObject(obj,"reason",why);
    cJSON_AddStringToObject(obj,"text",text ? text->valuestring : "");
    cJSON *rows=cJSON_AddArrayToObject(obj,"impact");
    if (!rows) { st=STATUS_ERR_NOMEM; goto done; }
    st=block_impact(ctx,edge,rows);
    if (st!=STATUS_OK) goto done;
    *out=cJSON_PrintUnformatted(obj);
    if (!*out) { st=STATUS_ERR_NOMEM; goto done; }
    st=app_schedule_scenario(ctx,SIM_SCEN_BLOCK_EDGE,edge,NULL);
    if (st!=STATUS_OK) goto done;
    table->last_id=entry->id;
    entry->next=table->head;
    table->head=entry;
    ApiBlock *scheduled=entry;
    entry=NULL;
    if (scheduled->until>=0) {
        SimScenario end={scheduled->until,SIM_SCEN_UNBLOCK_EDGE,edge};
        st=sim_schedule(app_sim(ctx),&end);
        if (st!=STATUS_OK) {
            scheduled->until=scheduled->original_until=-1;
            cJSON_ReplaceItemInObjectCaseSensitive(obj,"until_min",cJSON_CreateNull());
        }
    }
done:
    if (entry) { cJSON_Delete(entry->details); free(entry); }
    if (st!=STATUS_OK) { free(*out); *out=NULL; }
    cJSON_Delete(req);
    return st;
}

Status api_json_decision(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Sim *sim = app_sim_const(ctx);
    SimDecisionInfo info;
    Status st = sim_last_decision(sim, 0, NULL, NULL, NULL, NULL, &info);
    if (st != STATUS_OK && st != STATUS_ERR_EMPTY) return st;
    cJSON *root = cJSON_CreateObject();
    if (!root) return STATUS_ERR_NOMEM;
    cJSON_AddBoolToObject(root, "available", st == STATUS_OK);
    if (st == STATUS_ERR_EMPTY) return print_and_free(root, out);

    size_t n = (size_t)info.n_routes;
    double *demand = calloc(n, sizeof(*demand)), *cycle = calloc(n, sizeof(*cycle));
    int *before = calloc(n, sizeof(*before)), *target = calloc(n, sizeof(*target));
    cJSON *routes = cJSON_AddArrayToObject(root, "routes");
    st = STATUS_ERR_NOMEM;
    if (demand && cycle && before && target && routes) {
        st = sim_last_decision(sim, n, demand, cycle, before, target, &info);
        for (size_t i = 0; st == STATUS_OK && i < n; i++) {
            cJSON *row = cJSON_CreateObject();
            if (!row) { st = STATUS_ERR_NOMEM; break; }
            cJSON_AddItemToArray(routes, row);
            cJSON_AddNumberToObject(row, "route", (double)i);
            cJSON_AddStringToObject(row, "name", network_route_name(app_network(ctx), i));
            cJSON_AddNumberToObject(row, "demand", demand[i]);
            cJSON_AddNumberToObject(row, "cycle_s", cycle[i]);
            cJSON_AddNumberToObject(row, "buses_before", before[i]);
            cJSON_AddNumberToObject(row, "target", target[i]);
        }
    }
    free(demand); free(cycle); free(before); free(target);
    if (st != STATUS_OK) { cJSON_Delete(root); return st; }
    cJSON_AddNumberToObject(root, "time_min", info.time_min);
    cJSON_AddStringToObject(root, "outcome", info.outcome == 0 ? "applied" :
                           info.outcome == 1 ? "no_change" : "skipped");
    cJSON_AddNumberToObject(root, "moves", (double)info.moves);
    cJSON_AddNumberToObject(root, "proxy_cur", info.proxy_cur);
    cJSON_AddNumberToObject(root, "proxy_new", info.proxy_new);
    cJSON_AddNumberToObject(root, "improvement",
        info.proxy_cur != 0.0 ? (info.proxy_cur - info.proxy_new) / info.proxy_cur : 0.0);
    cJSON_AddNumberToObject(root, "hysteresis", app_sim_config(ctx)->realloc_hysteresis);
    return print_and_free(root, out);
}

Status api_json_moves(const AppCtx *ctx, int limit, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    if (limit < 1 || limit > 256) return STATUS_ERR_INVALID;
    cJSON *root = cJSON_CreateObject();
    cJSON *moves = cJSON_AddArrayToObject(root, "moves");
    if (!moves) { cJSON_Delete(root); return STATUS_ERR_NOMEM; }
    const Sim *sim = app_sim_const(ctx);
    size_t count = sim_move_reason_count(sim);
    for (size_t i = 0; i < count && i < (size_t)limit; i++) {
        SimMoveReason m;
        Status st = sim_move_reason(sim, count - 1 - i, &m);
        if (st != STATUS_OK) { cJSON_Delete(root); return st; }
        cJSON *row = cJSON_CreateObject();
        if (!row) { cJSON_Delete(root); return STATUS_ERR_NOMEM; }
        cJSON_AddItemToArray(moves, row);
        cJSON_AddNumberToObject(row, "time_min", m.time_min);
        cJSON_AddNumberToObject(row, "bus", m.bus);
        cJSON_AddNumberToObject(row, "from_route", m.from_route);
        cJSON_AddNumberToObject(row, "to_route", m.to_route);
        cJSON_AddNumberToObject(row, "entry_stop", m.entry_stop);
        const DemandStop *stop = m.entry_stop < 0 ? NULL :
            network_stop(app_network(ctx), (size_t)m.entry_stop);
        cJSON_AddStringToObject(row, "entry_stop_name", stop ? stop->name : "");
        cJSON_AddNumberToObject(row, "deadhead_s", m.deadhead_s);
        cJSON_AddNumberToObject(row, "astar_nodes", (double)m.astar_nodes);
        cJSON_AddStringToObject(row, "kind", m.kind == 0 ? "controller" :
                               m.kind == 1 ? "manual" : "anomaly");
        cJSON_AddBoolToObject(row, "cancelled", m.cancelled);
    }
    return print_and_free(root, out);
}

Status api_json_nowcast(const AppCtx *ctx, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;
    const Sim *sim = app_sim_const(ctx);
    int enabled = sim_nowcast_enabled(sim);
    cJSON *root = cJSON_CreateObject();
    cJSON *stops = cJSON_AddArrayToObject(root, "stops");
    if (!stops) { cJSON_Delete(root); return STATUS_ERR_NOMEM; }
    cJSON_AddBoolToObject(root, "enabled", enabled);
    size_t count = enabled ? network_stop_count(app_network(ctx)) : 0;
    for (size_t i = 0; i < count; i++) {
        double alpha, beta, multiplier;
        Status st = sim_nowcast_state(sim, i, &alpha, &beta, &multiplier);
        if (st != STATUS_OK) { cJSON_Delete(root); return st; }
        cJSON *row = cJSON_CreateObject();
        if (!row) { cJSON_Delete(root); return STATUS_ERR_NOMEM; }
        cJSON_AddItemToArray(stops, row);
        cJSON_AddNumberToObject(row, "stop", (double)i);
        cJSON_AddStringToObject(row, "name", network_stop(app_network(ctx), i)->name);
        cJSON_AddNumberToObject(row, "multiplier", multiplier);
        cJSON_AddNumberToObject(row, "alpha", alpha);
        cJSON_AddNumberToObject(row, "beta", beta);
    }
    return print_and_free(root, out);
}

Status api_json_sim_config(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;
    cJSON *input = cJSON_ParseWithOpts(body, NULL, 1);
    if (!cJSON_IsObject(input) || !input->child) { cJSON_Delete(input); return STATUS_ERR_INVALID; }
    int nowcast = app_sim_config(ctx)->nowcast;
    int mode = app_sim_config(ctx)->deadhead_mode;
    int seen_nowcast = 0, seen_mode = 0;
    cJSON *item;
    cJSON_ArrayForEach(item, input) {
        if (!strcmp(item->string, "nowcast") && cJSON_IsBool(item) && !seen_nowcast) {
            nowcast = cJSON_IsTrue(item);
            seen_nowcast = 1;
        } else if (!strcmp(item->string, "deadhead") && cJSON_IsString(item) && !seen_mode &&
                   (!strcmp(item->valuestring, "matrix") || !strcmp(item->valuestring, "astar"))) {
            mode = !strcmp(item->valuestring, "astar") ? SIM_DEADHEAD_ASTAR : SIM_DEADHEAD_MATRIX;
            seen_mode = 1;
        } else {
            cJSON_Delete(input);
            return STATUS_ERR_INVALID;
        }
    }
    cJSON_Delete(input);
    cJSON *root = cJSON_CreateObject();
    if (!root || !cJSON_AddBoolToObject(root, "nowcast", nowcast) ||
        !cJSON_AddStringToObject(root, "deadhead", mode == SIM_DEADHEAD_ASTAR ? "astar" : "matrix")) {
        cJSON_Delete(root);
        return STATUS_ERR_NOMEM;
    }
    Status st = app_set_sim_config(ctx, nowcast, mode);
    if (st != STATUS_OK) { cJSON_Delete(root); return st; }
    return print_and_free(root, out);
}

static cJSON *replay_stats_json(const SimStats *st) {
    cJSON *obj = cJSON_CreateObject();
    if (!obj) return NULL;
    cJSON_AddNumberToObject(obj, "served", (double)st->boarded);
    cJSON_AddNumberToObject(obj, "still_waiting", (double)st->still_waiting);
    cJSON_AddNumberToObject(obj, "mean_wait_s", sanitize_double(st->mean_wait_incl_censored_s));
    cJSON_AddNumberToObject(obj, "arrived", (double)st->arrived);
    return obj;
}

Status api_json_replay_compare(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;

    cJSON *input = cJSON_ParseWithOpts(body, NULL, 1);
    if (!cJSON_IsObject(input)) {
        cJSON_Delete(input);
        return STATUS_ERR_INVALID;
    }

    int route = -1;
    cJSON *route_item = cJSON_GetObjectItemCaseSensitive(input, "route");
    if (!cJSON_IsNumber(route_item) || !isfinite(route_item->valuedouble) ||
        floor(route_item->valuedouble) != route_item->valuedouble) {
        cJSON_Delete(input);
        return STATUS_ERR_INVALID;
    }
    route = (int)route_item->valuedouble;

    int has_duration = 0;
    double duration_min = 120.0;
    cJSON *dur_item = cJSON_GetObjectItemCaseSensitive(input, "duration_min");
    if (dur_item) {
        if (!cJSON_IsNumber(dur_item) || !isfinite(dur_item->valuedouble) ||
            dur_item->valuedouble < 15.0 || dur_item->valuedouble > 1440.0) {
            cJSON_Delete(input);
            return STATUS_ERR_INVALID;
        }
        has_duration = 1;
        duration_min = dur_item->valuedouble;
    }

    int has_surge = 0;
    size_t surge_stop = 0U;
    int surge_count = 0;
    cJSON *stop_item = cJSON_GetObjectItemCaseSensitive(input, "stop");
    cJSON *count_item = cJSON_GetObjectItemCaseSensitive(input, "count");
    if (stop_item || count_item) {
        if (!stop_item || !count_item ||
            !cJSON_IsNumber(stop_item) || !cJSON_IsNumber(count_item) ||
            !isfinite(stop_item->valuedouble) || !isfinite(count_item->valuedouble) ||
            floor(stop_item->valuedouble) != stop_item->valuedouble ||
            floor(count_item->valuedouble) != count_item->valuedouble ||
            stop_item->valuedouble < 0.0 ||
            count_item->valuedouble < 1.0 || count_item->valuedouble > 1000.0) {
            cJSON_Delete(input);
            return STATUS_ERR_INVALID;
        }
        has_surge = 1;
        surge_stop = (size_t)stop_item->valuedouble;
        surge_count = (int)count_item->valuedouble;
    }
    cJSON_Delete(input);

    uint64_t seed = 0;
    int target_route = route;
    int used_existing_reserve = 0;
    double horizon_min = 0.0;
    SimStats base_stats;
    SimStats spare_stats;
    memset(&base_stats, 0, sizeof(base_stats));
    memset(&spare_stats, 0, sizeof(spare_stats));

    Status st = app_replay_compare(ctx, route, has_duration, duration_min,
                                   has_surge, surge_stop, surge_count,
                                   &seed, &target_route, &used_existing_reserve,
                                   &base_stats, &spare_stats, &horizon_min);
    if (st != STATUS_OK) return st;

    cJSON *root = cJSON_CreateObject();
    cJSON *base_obj = replay_stats_json(&base_stats);
    cJSON *spare_obj = replay_stats_json(&spare_stats);
    if (!root || !base_obj || !spare_obj) {
        cJSON_Delete(root);
        cJSON_Delete(base_obj);
        cJSON_Delete(spare_obj);
        return STATUS_ERR_NOMEM;
    }
    cJSON_AddNumberToObject(root, "seed", (double)seed);
    cJSON_AddNumberToObject(root, "route", (double)target_route);
    cJSON_AddNumberToObject(root, "horizon_min", sanitize_double(horizon_min));
    cJSON_AddBoolToObject(root, "used_existing_reserve", used_existing_reserve);
    cJSON_AddBoolToObject(root, "has_surge", has_surge);
    if (has_surge) {
        cJSON_AddNumberToObject(root, "surge_stop", (double)surge_stop);
        cJSON_AddNumberToObject(root, "surge_count", (double)surge_count);
    }
    cJSON_AddItemToObject(root, "baseline", base_obj);
    cJSON_AddItemToObject(root, "with_spare", spare_obj);
    return print_and_free(root, out);
}

Status api_json_bus_timeline(const AppCtx *ctx, int bus_id, char **out) {
    if (!ctx || !out) return STATUS_ERR_NULL;
    *out = NULL;

    const Sim *sim = app_sim_const(ctx);
    if (!sim) return STATUS_ERR_INVALID;

    SimStopEvent events[SIM_TIMELINE_CAP];
    size_t count = 0;
    Status st = sim_bus_timeline(sim, bus_id, events, SIM_TIMELINE_CAP, &count);
    if (st != STATUS_OK) return st;

    size_t n_stops = 0;
    const DemandStop *stops = app_stops(ctx, &n_stops);

    cJSON *root = cJSON_CreateObject();
    cJSON *arr = cJSON_CreateArray();
    if (!root || !arr) {
        cJSON_Delete(root);
        cJSON_Delete(arr);
        return STATUS_ERR_NOMEM;
    }

    for (size_t i = 0; i < count; i++) {
        const SimStopEvent *ev = &events[i];
        cJSON *row = cJSON_CreateObject();
        if (!row) {
            cJSON_Delete(arr);
            cJSON_Delete(root);
            return STATUS_ERR_NOMEM;
        }
        const char *stop_name = (stops && ev->stop_idx >= 0 && (size_t)ev->stop_idx < n_stops)
                                    ? stops[ev->stop_idx].name
                                    : "";
        cJSON_AddNumberToObject(row, "time_min", sanitize_double(ev->time_s / 60.0));
        cJSON_AddNumberToObject(row, "route", (double)ev->route);
        cJSON_AddNumberToObject(row, "stop_idx", (double)ev->stop_idx);
        cJSON_AddStringToObject(row, "stop_name", stop_name);
        cJSON_AddNumberToObject(row, "onboard_before", (double)ev->onboard_before);
        cJSON_AddNumberToObject(row, "got_off", (double)ev->alighted);
        cJSON_AddBoolToObject(row, "got_off_simulated", 1);
        cJSON_AddNumberToObject(row, "boarded", (double)ev->boarded);
        cJSON_AddNumberToObject(row, "left_waiting", (double)ev->left_waiting);
        cJSON_AddItemToArray(arr, row);
    }

    cJSON_AddNumberToObject(root, "bus_id", (double)bus_id);
    cJSON_AddBoolToObject(root, "drop_offs_simulated", 1);
    cJSON_AddItemToObject(root, "events", arr);
    return print_and_free(root, out);
}

Status api_json_planner_route(AppCtx *ctx, const char *body, char **out) {
    (void)ctx;
    if (!body || !out) return STATUS_ERR_NULL;
    *out = NULL;

    cJSON *input = cJSON_ParseWithOpts(body, NULL, 1);
    if (!cJSON_IsObject(input)) {
        cJSON_Delete(input);
        return STATUS_ERR_INVALID;
    }

    cJSON *routes_arr = cJSON_GetObjectItemCaseSensitive(input, "routes");
    if (!cJSON_IsArray(routes_arr)) {
        cJSON_Delete(input);
        return STATUS_ERR_INVALID;
    }

    int n_routes_i = cJSON_GetArraySize(routes_arr);
    if (n_routes_i < 0 || n_routes_i > 256) {
        cJSON_Delete(input);
        return STATUS_ERR_INVALID;
    }
    size_t n_routes = (size_t)n_routes_i;

    PlannerPoint *closures = NULL;
    size_t n_closures = 0U;
    cJSON *closures_arr = cJSON_GetObjectItemCaseSensitive(input, "closures");
    if (closures_arr) {
        if (!cJSON_IsArray(closures_arr)) {
            cJSON_Delete(input);
            return STATUS_ERR_INVALID;
        }
        int nc = cJSON_GetArraySize(closures_arr);
        if (nc < 0 || nc > 16) {
            cJSON_Delete(input);
            return STATUS_ERR_INVALID;
        }
        n_closures = (size_t)nc;
        if (n_closures > 0U) {
            closures = (PlannerPoint *)calloc(n_closures, sizeof(PlannerPoint));
            if (!closures) {
                cJSON_Delete(input);
                return STATUS_ERR_NOMEM;
            }
            for (size_t i = 0; i < n_closures; i++) {
                cJSON *pt = cJSON_GetArrayItem(closures_arr, (int)i);
                if (!cJSON_IsArray(pt) || cJSON_GetArraySize(pt) != 2) {
                    free(closures);
                    cJSON_Delete(input);
                    return STATUS_ERR_INVALID;
                }
                cJSON *lat = cJSON_GetArrayItem(pt, 0);
                cJSON *lng = cJSON_GetArrayItem(pt, 1);
                if (!cJSON_IsNumber(lat) || !cJSON_IsNumber(lng) ||
                    !isfinite(lat->valuedouble) || !isfinite(lng->valuedouble)) {
                    free(closures);
                    cJSON_Delete(input);
                    return STATUS_ERR_INVALID;
                }
                closures[i].lat = lat->valuedouble;
                closures[i].lng = lng->valuedouble;
            }
        }
    }

    PlannerRouteInput *routes = NULL;
    PlannerPoint **paths = NULL;
    if (n_routes > 0U) {
        routes = (PlannerRouteInput *)calloc(n_routes, sizeof(PlannerRouteInput));
        paths = (PlannerPoint **)calloc(n_routes, sizeof(PlannerPoint *));
        if (!routes || !paths) {
            free(routes);
            free(paths);
            free(closures);
            cJSON_Delete(input);
            return STATUS_ERR_NOMEM;
        }
    }

    Status st = STATUS_OK;
    for (size_t r = 0; r < n_routes; r++) {
        cJSON *obj = cJSON_GetArrayItem(routes_arr, (int)r);
        if (!cJSON_IsObject(obj)) {
            st = STATUS_ERR_INVALID;
            break;
        }
        cJSON *idx_item = cJSON_GetObjectItemCaseSensitive(obj, "index");
        cJSON *spd_item = cJSON_GetObjectItemCaseSensitive(obj, "speed_kmh");
        cJSON *ppl_item = cJSON_GetObjectItemCaseSensitive(obj, "people");
        cJSON *path_arr = cJSON_GetObjectItemCaseSensitive(obj, "path");
        if (!cJSON_IsNumber(idx_item) || !cJSON_IsNumber(spd_item) ||
            !cJSON_IsNumber(ppl_item) || !cJSON_IsArray(path_arr)) {
            st = STATUS_ERR_INVALID;
            break;
        }
        int plen_i = cJSON_GetArraySize(path_arr);
        if (plen_i < 0 || plen_i > 2048) {
            st = STATUS_ERR_INVALID;
            break;
        }
        size_t plen = (size_t)plen_i;
        if (plen > 0U) {
            paths[r] = (PlannerPoint *)calloc(plen, sizeof(PlannerPoint));
            if (!paths[r]) {
                st = STATUS_ERR_NOMEM;
                break;
            }
            for (size_t i = 0; i < plen; i++) {
                cJSON *pt = cJSON_GetArrayItem(path_arr, (int)i);
                if (!cJSON_IsArray(pt) || cJSON_GetArraySize(pt) != 2) {
                    st = STATUS_ERR_INVALID;
                    break;
                }
                cJSON *lat = cJSON_GetArrayItem(pt, 0);
                cJSON *lng = cJSON_GetArrayItem(pt, 1);
                if (!cJSON_IsNumber(lat) || !cJSON_IsNumber(lng) ||
                    !isfinite(lat->valuedouble) || !isfinite(lng->valuedouble)) {
                    st = STATUS_ERR_INVALID;
                    break;
                }
                paths[r][i].lat = lat->valuedouble;
                paths[r][i].lng = lng->valuedouble;
            }
            if (st != STATUS_OK) break;
        }
        routes[r].index = (int)idx_item->valuedouble;
        routes[r].speed_kmh = spd_item->valuedouble;
        routes[r].people = (int)ppl_item->valuedouble;
        routes[r].path = paths[r];
        routes[r].path_len = plen;
    }

    cJSON_Delete(input);

    PlannerResult pr;
    pr.best_index = -1;
    pr.ranked = NULL;
    pr.ranked_count = 0U;

    if (st == STATUS_OK) {
        st = planner_rank_routes(routes, n_routes, closures, n_closures, &pr);
    }

    if (paths) {
        for (size_t r = 0; r < n_routes; r++) free(paths[r]);
        free(paths);
    }
    free(routes);
    free(closures);

    if (st != STATUS_OK) {
        planner_result_free(&pr);
        return st;
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *ranked_arr = cJSON_CreateArray();
    if (!root || !ranked_arr) {
        cJSON_Delete(root);
        cJSON_Delete(ranked_arr);
        planner_result_free(&pr);
        return STATUS_ERR_NOMEM;
    }
    for (size_t i = 0; i < pr.ranked_count; i++) {
        cJSON *row = cJSON_CreateObject();
        if (!row) {
            cJSON_Delete(ranked_arr);
            cJSON_Delete(root);
            planner_result_free(&pr);
            return STATUS_ERR_NOMEM;
        }
        cJSON_AddNumberToObject(row, "index", (double)pr.ranked[i].index);
        cJSON_AddNumberToObject(row, "people", (double)pr.ranked[i].people);
        cJSON_AddNumberToObject(row, "minutes", sanitize_double(pr.ranked[i].minutes));
        cJSON_AddNumberToObject(row, "km", sanitize_double(pr.ranked[i].km));
        cJSON_AddNumberToObject(row, "nodes_explored", (double)pr.ranked[i].nodes_explored);
        cJSON_AddItemToArray(ranked_arr, row);
    }
    cJSON_AddNumberToObject(root, "best_index", (double)pr.best_index);
    cJSON_AddItemToObject(root, "ranked", ranked_arr);
    planner_result_free(&pr);
    return print_and_free(root, out);
}

typedef struct CurlMemBuf {
    char *data;
    size_t len;
} CurlMemBuf;

static size_t curl_mem_write(void *contents, size_t size, size_t nmemb, void *userp) {
    size_t bytes = size * nmemb;
    CurlMemBuf *mb = (CurlMemBuf *)userp;
    if (bytes == 0U || mb->len + bytes > 65536U) return 0U;
    char *next = (char *)realloc(mb->data, mb->len + bytes + 1U);
    if (!next) return 0U;
    mb->data = next;
    memcpy(mb->data + mb->len, contents, bytes);
    mb->len += bytes;
    mb->data[mb->len] = '\0';
    return bytes;
}

Status api_json_traffic_flow(const char *point, int *http_status_out, char **out) {
    if (!out || !http_status_out) return STATUS_ERR_NULL;
    *out = NULL;
    *http_status_out = 500;

    if (!point || point[0] == '\0') {
        *http_status_out = 400;
        *out = api_json_error("invalid_argument", "Choose a point in Bengaluru.");
        return STATUS_OK;
    }

    double lat = 0.0;
    double lng = 0.0;
    char extra = '\0';
    if (sscanf(point, "%lf,%lf%c", &lat, &lng, &extra) != 2 ||
        !isfinite(lat) || !isfinite(lng) ||
        lat < 12.0 || lat > 14.0 || lng < 77.0 || lng > 78.5) {
        *http_status_out = 400;
        *out = api_json_error("invalid_argument", "Choose a point in Bengaluru.");
        return STATUS_OK;
    }

    (void)env_load_default();
    const char *key = getenv("TOMTOM_API_KEY");
    if (!key || key[0] == '\0') {
        *http_status_out = 503;
        *out = api_json_error("unavailable", "Set TOMTOM_API_KEY on the backend server and restart it.");
        return STATUS_OK;
    }

    char url[512];
    if (tomtom_build_url(url, sizeof(url), key, lat, lng) != STATUS_OK) {
        *http_status_out = 500;
        *out = api_json_error("internal", "Could not build TomTom request URL.");
        return STATUS_OK;
    }

    CURL *curl = curl_easy_init();
    if (!curl) {
        *http_status_out = 502;
        *out = api_json_error("upstream_error", "Could not initialize HTTP client.");
        return STATUS_OK;
    }

    CurlMemBuf mb = { NULL, 0U };
    curl_easy_setopt(curl, CURLOPT_URL, url);
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, curl_mem_write);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &mb);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT_MS, 6500L);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT_MS, 4000L);
    curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 1L);

    CURLcode rc = curl_easy_perform(curl);
    long upstream_status = 0L;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &upstream_status);
    curl_easy_cleanup(curl);

    if (rc != CURLE_OK || !mb.data || upstream_status < 200L || upstream_status >= 300L) {
        free(mb.data);
        *http_status_out = 502;
        *out = api_json_error("upstream_error", "Could not reach TomTom for this road.");
        return STATUS_OK;
    }

    TomTomFlow flow;
    memset(&flow, 0, sizeof(flow));
    Status pst = tomtom_parse_flow_json(mb.data, &flow);
    free(mb.data);
    if (pst != STATUS_OK || !isfinite(flow.current_speed) || flow.current_speed < 0.0) {
        *http_status_out = 502;
        *out = api_json_error("upstream_error", "No traffic speed available here.");
        return STATUS_OK;
    }

    cJSON *root = cJSON_CreateObject();
    if (!root) return STATUS_ERR_NOMEM;
    cJSON_AddNumberToObject(root, "speed", sanitize_double(flow.current_speed));
    cJSON_AddBoolToObject(root, "closed", flow.road_closure ? 1 : 0);
    *http_status_out = 200;
    return print_and_free(root, out);
}

void dispatch_step_stop(int onboard, int waiting, int capacity, const char *dropoff_mode,
                        int is_origin, int is_dest,
                        int *got_off_out, int *boarded_out,
                        int *leaving_out, int *still_waiting_out) {
    int safe_onboard = (onboard > 0) ? onboard : 0;
    int safe_waiting = (waiting > 0) ? waiting : 0;
    int safe_cap = (capacity > 0) ? capacity : DEFAULT_BUS_CAPACITY;

    if (is_dest) {
        if (got_off_out) *got_off_out = safe_onboard;
        if (boarded_out) *boarded_out = 0;
        if (leaving_out) *leaving_out = 0;
        if (still_waiting_out) *still_waiting_out = 0;
        return;
    }

    int got_off = 0;
    if (!is_origin) {
        if (!dropoff_mode || strcmp(dropoff_mode, "none") == 0) {
            got_off = 0;
        } else if (strcmp(dropoff_mode, "fixed1") == 0) {
            got_off = (safe_onboard >= 1) ? 1 : 0;
        } else if (strcmp(dropoff_mode, "fixed2") == 0) {
            got_off = (safe_onboard >= 2) ? 2 : safe_onboard;
        } else {
            /* pct80: round 80% to nearest whole person. */
            got_off = (int)floor((double)safe_onboard * 0.8 + 0.5);
            if (got_off > safe_onboard) got_off = safe_onboard;
            if (got_off < 0) got_off = 0;
        }
    }

    int rem_onboard = safe_onboard - got_off;
    int free_seats = safe_cap - rem_onboard;
    if (free_seats < 0) free_seats = 0;
    int boarded = (safe_waiting < free_seats) ? safe_waiting : free_seats;

    if (got_off_out) *got_off_out = got_off;
    if (boarded_out) *boarded_out = boarded;
    if (leaving_out) *leaving_out = rem_onboard + boarded;
    if (still_waiting_out) *still_waiting_out = safe_waiting - boarded;
}

static int compute_required_buses_sequential(const int *initial_waiting, size_t n_stops,
                                             int capacity, const char *dropoff_mode) {
    if (!initial_waiting || n_stops < 2 || capacity < 1) return 0;
    int total = 0;
    for (size_t i = 0; i + 1 < n_stops; i++) {
        if (initial_waiting[i] > 0) total += initial_waiting[i];
    }
    if (total == 0) return 0;

    int *rem = (int *)malloc(n_stops * sizeof(int));
    if (!rem) return (total + capacity - 1) / capacity;
    for (size_t i = 0; i < n_stops; i++) {
        rem[i] = (i + 1 < n_stops && initial_waiting[i] > 0) ? initial_waiting[i] : 0;
    }

    int buses = 0;
    int remaining_total = total;
    while (remaining_total > 0 && buses < 200) {
        int onboard = 0;
        int picked_this_bus = 0;
        for (size_t i = 0; i < n_stops; i++) {
            int got_off = 0;
            int boarded = 0;
            int leaving = 0;
            int still = 0;
            dispatch_step_stop(onboard, rem[i], capacity, dropoff_mode,
                               (i == 0), (i + 1 == n_stops),
                               &got_off, &boarded, &leaving, &still);
            rem[i] = still;
            onboard = leaving;
            picked_this_bus += boarded;
        }
        buses++;
        remaining_total -= picked_this_bus;
        if (picked_this_bus == 0) break;
    }

    free(rem);
    return buses;
}

Status api_json_dispatch_preview(AppCtx *ctx, const char *body, char **out) {
    if (!ctx || !body || !out) return STATUS_ERR_NULL;
    *out = NULL;

    cJSON *req = cJSON_ParseWithOpts(body, NULL, 1);
    if (!req || !cJSON_IsObject(req)) {
        cJSON_Delete(req);
        return STATUS_ERR_INVALID;
    }

    const cJSON *service_item = cJSON_GetObjectItemCaseSensitive(req, "service");
    const cJSON *stops_item = cJSON_GetObjectItemCaseSensitive(req, "stops");
    const cJSON *budget_item = cJSON_GetObjectItemCaseSensitive(req, "budget");
    const cJSON *cap_item = cJSON_GetObjectItemCaseSensitive(req, "capacity");
    const cJSON *mode_item = cJSON_GetObjectItemCaseSensitive(req, "dropoff_mode");

    if (!cJSON_IsString(service_item) || !service_item->valuestring ||
        !cJSON_IsArray(stops_item) ||
        !cJSON_IsNumber(budget_item) || !isfinite(budget_item->valuedouble) ||
        budget_item->valuedouble < 0.0 || budget_item->valuedouble > 200.0) {
        cJSON_Delete(req);
        return STATUS_ERR_INVALID;
    }

    size_t n_stops = (size_t)cJSON_GetArraySize(stops_item);
    if (n_stops < 2 || n_stops > 256) {
        cJSON_Delete(req);
        return STATUS_ERR_INVALID;
    }

    const SimConfig *sc = app_sim_config(ctx);
    int capacity = (sc && sc->bus_capacity > 0) ? sc->bus_capacity : DEFAULT_BUS_CAPACITY;
    if (cap_item) {
        if (!cJSON_IsNumber(cap_item) || !isfinite(cap_item->valuedouble) ||
            cap_item->valuedouble < 1.0 || cap_item->valuedouble > 500.0) {
            cJSON_Delete(req);
            return STATUS_ERR_INVALID;
        }
        capacity = (int)floor(cap_item->valuedouble);
    }

    const char *dropoff_mode = "none";
    if (mode_item && cJSON_IsString(mode_item) && mode_item->valuestring) {
        if (strcmp(mode_item->valuestring, "none") == 0 ||
            strcmp(mode_item->valuestring, "fixed1") == 0 ||
            strcmp(mode_item->valuestring, "fixed2") == 0 ||
            strcmp(mode_item->valuestring, "pct80") == 0) {
            dropoff_mode = mode_item->valuestring;
        } else {
            cJSON_Delete(req);
            return STATUS_ERR_INVALID;
        }
    }

    int budget = (int)floor(budget_item->valuedouble);
    const char **names = (const char **)calloc(n_stops, sizeof(const char *));
    int *initial_waiting = (int *)calloc(n_stops, sizeof(int));
    int *rem_waiting = (int *)calloc(n_stops, sizeof(int));
    int *agg_got_off = (int *)calloc(n_stops, sizeof(int));
    int *agg_boarded = (int *)calloc(n_stops, sizeof(int));
    if (!names || !initial_waiting || !rem_waiting || !agg_got_off || !agg_boarded) {
        free(names);
        free(initial_waiting);
        free(rem_waiting);
        free(agg_got_off);
        free(agg_boarded);
        cJSON_Delete(req);
        return STATUS_ERR_NOMEM;
    }

    int total_waiting = 0;
    for (size_t i = 0; i < n_stops; i++) {
        const cJSON *s = cJSON_GetArrayItem(stops_item, (int)i);
        const cJSON *nm = cJSON_GetObjectItemCaseSensitive(s, "name");
        const cJSON *wt = cJSON_GetObjectItemCaseSensitive(s, "waiting");
        if (!cJSON_IsObject(s) || !cJSON_IsString(nm) || !nm->valuestring ||
            !cJSON_IsNumber(wt) || !isfinite(wt->valuedouble) || wt->valuedouble < 0.0) {
            free(names);
            free(initial_waiting);
            free(rem_waiting);
            free(agg_got_off);
            free(agg_boarded);
            cJSON_Delete(req);
            return STATUS_ERR_INVALID;
        }
        names[i] = nm->valuestring;
        int w = (int)floor(wt->valuedouble);
        if (i + 1 < n_stops) {
            initial_waiting[i] = w;
            rem_waiting[i] = w;
            total_waiting += w;
        } else {
            /* Destination B is not a pickup stop. */
            initial_waiting[i] = 0;
            rem_waiting[i] = 0;
        }
    }

    /* Read available reserve buses without modifying the live simulation. */
    const Sim *sim = app_sim_const(ctx);
    int reserve_ids[256];
    int available_reserve = 0;
    if (sim) {
        size_t n_buses = sim_bus_count(sim);
        for (size_t i = 0; i < n_buses && available_reserve < 256; i++) {
            SimBusInfo bi;
            memset(&bi, 0, sizeof(bi));
            if (sim_bus_info(sim, i, &bi) == STATUS_OK &&
                bi.state == SIM_BUS_RESERVE && bi.pending_route < 0) {
                reserve_ids[available_reserve++] = bi.id;
            }
        }
    }

    int required = compute_required_buses_sequential(initial_waiting, n_stops, capacity, dropoff_mode);
    int assigned = required;
    if (budget < assigned) assigned = budget;
    if (available_reserve < assigned) assigned = available_reserve;
    if (assigned < 0) assigned = 0;

    const char *limiting_factor = "capacity";
    const char *assigned_reason = "Enough buses assigned to clear the planned queues.";
    if (assigned < required) {
        if (available_reserve < required && available_reserve <= budget) {
            limiting_factor = "fleet";
            assigned_reason = "Fewer buses assigned than required because the fleet has fewer available reserve buses.";
        } else if (budget < required) {
            limiting_factor = "budget";
            assigned_reason = "Fewer buses assigned than required because the bus budget caps dispatch.";
        }
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *bus_ids_arr = cJSON_CreateArray();
    cJSON *buses_arr = cJSON_CreateArray();
    cJSON *summary_stops = cJSON_CreateArray();
    cJSON *totals = cJSON_CreateObject();
    if (!root || !bus_ids_arr || !buses_arr || !summary_stops || !totals) {
        cJSON_Delete(root);
        cJSON_Delete(bus_ids_arr);
        cJSON_Delete(buses_arr);
        cJSON_Delete(summary_stops);
        cJSON_Delete(totals);
        free(names);
        free(initial_waiting);
        free(rem_waiting);
        free(agg_got_off);
        free(agg_boarded);
        cJSON_Delete(req);
        return STATUS_ERR_NOMEM;
    }

    int total_picked_up = 0;
    int total_delivered_to_b = 0;
    int total_got_off_earlier = 0;

    for (int b = 0; b < assigned; b++) {
        int bus_id = reserve_ids[b];
        cJSON_AddItemToArray(bus_ids_arr, cJSON_CreateNumber((double)bus_id));
        cJSON *bus_obj = cJSON_CreateObject();
        cJSON *stops_arr = cJSON_CreateArray();
        cJSON_AddNumberToObject(bus_obj, "bus_id", (double)bus_id);
        cJSON_AddNumberToObject(bus_obj, "bus_index", (double)(b + 1));

        int onboard = 0;
        for (size_t i = 0; i < n_stops; i++) {
            int arrived = onboard;
            int got_off = 0;
            int boarded = 0;
            int leaving = 0;
            int still = 0;
            dispatch_step_stop(onboard, rem_waiting[i], capacity, dropoff_mode,
                               (i == 0), (i + 1 == n_stops),
                               &got_off, &boarded, &leaving, &still);
            rem_waiting[i] = still;
            onboard = leaving;
            agg_got_off[i] += got_off;
            agg_boarded[i] += boarded;
            total_picked_up += boarded;
            if (i + 1 == n_stops) {
                total_delivered_to_b += got_off;
            } else {
                total_got_off_earlier += got_off;
            }

            cJSON *st_obj = cJSON_CreateObject();
            cJSON_AddNumberToObject(st_obj, "idx", (double)i);
            cJSON_AddStringToObject(st_obj, "name", names[i]);
            cJSON_AddNumberToObject(st_obj, "arrived_onboard", (double)arrived);
            cJSON_AddNumberToObject(st_obj, "got_off", (double)got_off);
            cJSON_AddNumberToObject(st_obj, "boarded", (double)boarded);
            cJSON_AddNumberToObject(st_obj, "leaving_onboard", (double)leaving);
            cJSON_AddNumberToObject(st_obj, "still_waiting", (double)still);
            cJSON_AddItemToArray(stops_arr, st_obj);
        }
        cJSON_AddItemToObject(bus_obj, "stops", stops_arr);
        cJSON_AddItemToArray(buses_arr, bus_obj);
    }

    int total_still_waiting = 0;
    for (size_t i = 0; i < n_stops; i++) {
        if (i + 1 < n_stops) total_still_waiting += rem_waiting[i];
        cJSON *ss = cJSON_CreateObject();
        cJSON_AddNumberToObject(ss, "idx", (double)i);
        cJSON_AddStringToObject(ss, "name", names[i]);
        cJSON_AddNumberToObject(ss, "initial_waiting", (double)initial_waiting[i]);
        cJSON_AddNumberToObject(ss, "total_got_off", (double)agg_got_off[i]);
        cJSON_AddNumberToObject(ss, "total_boarded", (double)agg_boarded[i]);
        cJSON_AddNumberToObject(ss, "still_waiting", (double)rem_waiting[i]);
        cJSON_AddItemToArray(summary_stops, ss);
    }

    cJSON_AddBoolToObject(root, "simulated_preview", 1);
    cJSON_AddStringToObject(root, "service", service_item->valuestring);
    cJSON_AddStringToObject(root, "destination", names[n_stops - 1]);
    cJSON_AddNumberToObject(root, "stop_count", (double)n_stops);
    cJSON_AddStringToObject(root, "dropoff_mode", dropoff_mode);
    cJSON_AddNumberToObject(root, "capacity", (double)capacity);
    cJSON_AddNumberToObject(root, "required", (double)required);
    cJSON_AddNumberToObject(root, "budget", (double)budget);
    cJSON_AddNumberToObject(root, "available_reserve", (double)available_reserve);
    cJSON_AddNumberToObject(root, "assigned", (double)assigned);
    cJSON_AddStringToObject(root, "limiting_factor", limiting_factor);
    cJSON_AddStringToObject(root, "assigned_reason", assigned_reason);
    cJSON_AddItemToObject(root, "assigned_bus_ids", bus_ids_arr);
    cJSON_AddItemToObject(root, "buses", buses_arr);
    cJSON_AddItemToObject(root, "summary_stops", summary_stops);

    cJSON_AddNumberToObject(totals, "waiting", (double)total_waiting);
    cJSON_AddNumberToObject(totals, "picked_up", (double)total_picked_up);
    cJSON_AddNumberToObject(totals, "delivered_to_b", (double)total_delivered_to_b);
    cJSON_AddNumberToObject(totals, "got_off_earlier", (double)total_got_off_earlier);
    cJSON_AddNumberToObject(totals, "still_waiting", (double)total_still_waiting);
    cJSON_AddBoolToObject(totals, "balanced_demand",
                          total_waiting == total_picked_up + total_still_waiting);
    cJSON_AddBoolToObject(totals, "balanced_riders",
                          total_picked_up == total_delivered_to_b + total_got_off_earlier);
    cJSON_AddItemToObject(root, "totals", totals);

    free(names);
    free(initial_waiting);
    free(rem_waiting);
    free(agg_got_off);
    free(agg_boarded);
    cJSON_Delete(req);
    return print_and_free(root, out);
}

typedef struct LlCollectCtx {
    cJSON *nodes_arr;
    char *traversal;
    size_t trav_len;
    size_t trav_cap;
    size_t index;
    size_t total;
    int error;
} LlCollectCtx;

static int ll_append_str(LlCollectCtx *c, const char *s) {
    if (!c || !s || c->error) return 0;
    size_t add = strlen(s);
    if (c->trav_len + add + 1U > c->trav_cap) {
        size_t new_cap = (c->trav_cap == 0) ? 256U : c->trav_cap * 2U;
        while (new_cap < c->trav_len + add + 1U) new_cap *= 2U;
        char *tmp = (char *)realloc(c->traversal, new_cap);
        if (!tmp) {
            c->error = 1;
            return 0;
        }
        c->traversal = tmp;
        c->trav_cap = new_cap;
    }
    memcpy(c->traversal + c->trav_len, s, add);
    c->trav_len += add;
    c->traversal[c->trav_len] = '\0';
    return 1;
}

static void ll_collect_visit(void *item, void *user_ctx) {
    LlCollectCtx *c = (LlCollectCtx *)user_ctx;
    const char *name = (const char *)item;
    if (!c || !name || c->error) return;

    size_t i = c->index;
    int is_head = (i == 0);
    int is_tail = (i + 1U == c->total);

    if (i > 0) (void)ll_append_str(c, " \xe2\x86\x92 "); /* UTF-8 → */
    (void)ll_append_str(c, name);
    if (is_head && is_tail) {
        (void)ll_append_str(c, " (head, tail)");
    } else if (is_head) {
        (void)ll_append_str(c, " (head)");
    } else if (is_tail) {
        (void)ll_append_str(c, " (tail)");
    }

    cJSON *node = cJSON_CreateObject();
    if (!node) {
        c->error = 1;
        return;
    }
    cJSON_AddNumberToObject(node, "index", (double)i);
    cJSON_AddStringToObject(node, "name", name);
    cJSON_AddBoolToObject(node, "is_head", is_head);
    cJSON_AddBoolToObject(node, "is_tail", is_tail);
    cJSON_AddItemToArray(c->nodes_arr, node);
    c->index++;
}

Status api_json_linkedlist_route(AppCtx *ctx, const char *body, char **out) {
    (void)ctx;
    if (!body || !out) return STATUS_ERR_NULL;
    *out = NULL;

    cJSON *req = cJSON_ParseWithOpts(body, NULL, 1);
    if (!req || !cJSON_IsObject(req)) {
        cJSON_Delete(req);
        return STATUS_ERR_INVALID;
    }
    const cJSON *stops_item = cJSON_GetObjectItemCaseSensitive(req, "stops");
    if (!cJSON_IsArray(stops_item)) {
        cJSON_Delete(req);
        return STATUS_ERR_INVALID;
    }
    size_t n = (size_t)cJSON_GetArraySize(stops_item);
    if (n < 1 || n > 256) {
        cJSON_Delete(req);
        return STATUS_ERR_INVALID;
    }

    LinkedList *list = ll_create(free);
    if (!list) {
        cJSON_Delete(req);
        return STATUS_ERR_NOMEM;
    }

    for (size_t i = 0; i < n; i++) {
        const cJSON *el = cJSON_GetArrayItem(stops_item, (int)i);
        if (!cJSON_IsString(el) || !el->valuestring || el->valuestring[0] == '\0') {
            ll_destroy(list);
            cJSON_Delete(req);
            return STATUS_ERR_INVALID;
        }
        size_t len = strlen(el->valuestring);
        char *copy = (char *)malloc(len + 1U);
        if (!copy) {
            ll_destroy(list);
            cJSON_Delete(req);
            return STATUS_ERR_NOMEM;
        }
        memcpy(copy, el->valuestring, len + 1U);
        if (ll_append(list, copy) != STATUS_OK) {
            free(copy);
            ll_destroy(list);
            cJSON_Delete(req);
            return STATUS_ERR_NOMEM;
        }
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *nodes_arr = cJSON_CreateArray();
    if (!root || !nodes_arr) {
        cJSON_Delete(root);
        cJSON_Delete(nodes_arr);
        ll_destroy(list);
        cJSON_Delete(req);
        return STATUS_ERR_NOMEM;
    }

    LlCollectCtx col;
    memset(&col, 0, sizeof(col));
    col.nodes_arr = nodes_arr;
    col.total = ll_size(list);
    ll_foreach(list, ll_collect_visit, &col);
    if (!col.error) {
        (void)ll_append_str(&col, " \xe2\x86\x92 NULL");
    }

    if (col.error) {
        free(col.traversal);
        cJSON_Delete(nodes_arr);
        cJSON_Delete(root);
        ll_destroy(list);
        cJSON_Delete(req);
        return STATUS_ERR_NOMEM;
    }

    /* Link each node's `next` field from the traversed node order. */
    for (size_t i = 0; i < col.index; i++) {
        cJSON *cur = cJSON_GetArrayItem(nodes_arr, (int)i);
        if (i + 1U < col.index) {
            cJSON *nxt = cJSON_GetArrayItem(nodes_arr, (int)(i + 1U));
            const cJSON *nxt_name = cJSON_GetObjectItemCaseSensitive(nxt, "name");
            cJSON_AddStringToObject(cur, "next", nxt_name ? nxt_name->valuestring : "");
        } else {
            cJSON_AddNullToObject(cur, "next");
        }
    }

    cJSON_AddStringToObject(root, "source", "c_linkedlist");
    cJSON_AddNumberToObject(root, "size", (double)ll_size(list));
    cJSON_AddStringToObject(root, "traversal", col.traversal ? col.traversal : "NULL");
    cJSON_AddItemToObject(root, "nodes", nodes_arr);

    free(col.traversal);
    ll_destroy(list);
    cJSON_Delete(req);
    return print_and_free(root, out);
}
