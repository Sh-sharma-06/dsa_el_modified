/**
 * @file nowcast.c
 * @brief Online Gamma-Poisson per-stop demand multiplier nowcaster.
 */

#include "nowcast.h"
#include <math.h>
#include <stdlib.h>

typedef struct {
    double alpha;
    double beta;
} NowcastStop;

struct Nowcaster {
    NowcastConfig cfg;
    size_t n_stops;
    NowcastStop *stops;
};

void nowcast_config_default(NowcastConfig *c) {
    if (!c) return;
    c->prior_strength = 8.0;
    c->forgetting = 0.8;
    c->min_mult = 0.2;
    c->max_mult = 8.0;
}

static int valid_config(const NowcastConfig *c) {
    if (!c) return 0;
    if (!isfinite(c->prior_strength) || c->prior_strength <= 0.0) return 0;
    if (!isfinite(c->forgetting) || c->forgetting < 0.0 || c->forgetting > 1.0) return 0;
    if (!isfinite(c->min_mult) || c->min_mult <= 0.0) return 0;
    if (!isfinite(c->max_mult) || c->max_mult < c->min_mult) return 0;
    return 1;
}

Nowcaster *nowcast_create(size_t n_stops, const NowcastConfig *cfg) {
    if (n_stops == 0) return NULL;
    NowcastConfig c;
    if (cfg) {
        c = *cfg;
    } else {
        nowcast_config_default(&c);
    }
    if (!valid_config(&c)) return NULL;

    Nowcaster *n = (Nowcaster *)calloc(1, sizeof(Nowcaster));
    if (!n) return NULL;
    n->cfg = c;
    n->n_stops = n_stops;
    n->stops = (NowcastStop *)calloc(n_stops, sizeof(NowcastStop));
    if (!n->stops) {
        free(n);
        return NULL;
    }
    for (size_t i = 0; i < n_stops; i++) {
        n->stops[i].alpha = c.prior_strength;
        n->stops[i].beta = c.prior_strength;
    }
    return n;
}

void nowcast_destroy(Nowcaster *n) {
    if (!n) return;
    free(n->stops);
    free(n);
}

Status nowcast_update(Nowcaster *n, size_t stop, double expected, int observed) {
    if (!n) return STATUS_ERR_NULL;
    if (stop >= n->n_stops || !isfinite(expected) || expected < 0.0 || observed < 0) {
        return STATUS_ERR_INVALID;
    }
    double rho = n->cfg.forgetting;
    double p = n->cfg.prior_strength;
    NowcastStop *st = &n->stops[stop];
    st->alpha = rho * st->alpha + (1.0 - rho) * p + (double)observed;
    st->beta = rho * st->beta + (1.0 - rho) * p + expected;
    return STATUS_OK;
}

double nowcast_multiplier(const Nowcaster *n, size_t stop) {
    if (!n || stop >= n->n_stops) return NAN;
    const NowcastStop *st = &n->stops[stop];
    double ratio = st->alpha / st->beta;
    if (ratio < n->cfg.min_mult) return n->cfg.min_mult;
    if (ratio > n->cfg.max_mult) return n->cfg.max_mult;
    return ratio;
}

Status nowcast_get(const Nowcaster *n, size_t stop, double *alpha, double *beta) {
    if (!n || !alpha || !beta) return STATUS_ERR_NULL;
    if (stop >= n->n_stops) return STATUS_ERR_INVALID;
    *alpha = n->stops[stop].alpha;
    *beta = n->stops[stop].beta;
    return STATUS_OK;
}
