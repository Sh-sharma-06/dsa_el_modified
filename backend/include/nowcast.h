/**
 * @file nowcast.h
 * @brief Online Gamma-Poisson per-stop arrival rate multiplier nowcaster.
 *
 * NOTE: Not thread-safe. Pure module depending only on common.h.
 */

#ifndef TRANSPORT_NOWCAST_H
#define TRANSPORT_NOWCAST_H

#include "common.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct Nowcaster Nowcaster;

typedef struct NowcastConfig {
    double prior_strength;
    double forgetting;
    double min_mult;
    double max_mult;
} NowcastConfig;

/**
 * @brief Populates c with default Gamma-Poisson nowcaster settings:
 *        prior_strength = 8.0, forgetting = 0.8, min_mult = 0.2, max_mult = 8.0.
 */
void nowcast_config_default(NowcastConfig *c);

/**
 * @brief Allocates a per-stop nowcaster for n_stops stops.
 * @param n_stops Number of stops (> 0).
 * @param cfg Configuration (NULL uses defaults).
 * @return Newly allocated Nowcaster, or NULL on invalid args / allocation failure.
 */
Nowcaster *nowcast_create(size_t n_stops, const NowcastConfig *cfg);

/**
 * @brief Frees a Nowcaster (NULL-safe).
 */
void nowcast_destroy(Nowcaster *n);

/**
 * @brief Updates the stop's Gamma-Poisson posterior with one slice observation.
 *
 * alpha = rho * alpha + (1 - rho) * prior_strength + observed
 * beta  = rho * beta  + (1 - rho) * prior_strength + expected
 */
Status nowcast_update(Nowcaster *n, size_t stop, double expected, int observed);

/**
 * @brief Returns the clamped posterior mean multiplier alpha/beta for stop, or NAN on invalid args.
 */
double nowcast_multiplier(const Nowcaster *n, size_t stop);

/**
 * @brief Reads the current Gamma posterior parameters (alpha, beta) for stop.
 */
Status nowcast_get(const Nowcaster *n, size_t stop, double *alpha, double *beta);

#ifdef __cplusplus
}
#endif

#endif /* TRANSPORT_NOWCAST_H */
