/**
 * @file test_nowcast.c
 * @brief Unit tests for the online Gamma-Poisson nowcaster.
 */

#include "nowcast.h"
#include "demand_model.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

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
    if (isnan((double)(a)) || fabs((double)(a) - (double)(b)) > (double)(eps)) { \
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

#define ASSERT_NULL(ptr)                                                       \
  do {                                                                         \
    g_assertions_run++;                                                        \
    if ((ptr) != NULL) {                                                       \
      printf("FAILED assertion at %s:%d: %s == NULL\n", __FILE__, __LINE__,    \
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

/* 1. Initial prior state: alpha = 8, beta = 8, multiplier = 1.0 for every stop. */
static void test_nowcast_initial_state(void) {
  TEST_START("test_nowcast_initial_state");
  Nowcaster *n = nowcast_create(5, NULL);
  ASSERT_NOT_NULL(n);

  for (size_t i = 0; i < 5; i++) {
    double a = 0.0, b = 0.0;
    ASSERT_EQ(nowcast_get(n, i, &a, &b), STATUS_OK);
    ASSERT_APPROX(a, 8.0, 1e-6);
    ASSERT_APPROX(b, 8.0, 1e-6);
    ASSERT_APPROX(nowcast_multiplier(n, i), 1.0, 1e-6);
  }

  nowcast_destroy(n);
  TEST_PASS();
}

/*
 * 2. Two sequential updates with default config (prior=8, rho=0.8):
 * Update 1 (expected=10, observed=30):
 *   alpha1 = 0.8*8 + 0.2*8 + 30 = 6.4 + 1.6 + 30 = 38
 *   beta1  = 0.8*8 + 0.2*8 + 10 = 6.4 + 1.6 + 10 = 18
 *   mult1  = 38 / 18 = 2.111111...
 * Update 2 (expected=10, observed=10):
 *   alpha2 = 0.8*38 + 1.6 + 10 = 30.4 + 11.6 = 42
 *   beta2  = 0.8*18 + 1.6 + 10 = 14.4 + 11.6 = 26
 *   mult2  = 42 / 26 = 1.615384615...
 */
static void test_nowcast_two_updates(void) {
  TEST_START("test_nowcast_two_updates");
  Nowcaster *n = nowcast_create(4, NULL);
  ASSERT_NOT_NULL(n);

  ASSERT_EQ(nowcast_update(n, 0, 10.0, 30), STATUS_OK);
  double a = 0.0, b = 0.0;
  ASSERT_EQ(nowcast_get(n, 0, &a, &b), STATUS_OK);
  ASSERT_APPROX(a, 38.0, 1e-6);
  ASSERT_APPROX(b, 18.0, 1e-6);
  ASSERT_APPROX(nowcast_multiplier(n, 0), 38.0 / 18.0, 1e-6);

  ASSERT_EQ(nowcast_update(n, 0, 10.0, 10), STATUS_OK);
  ASSERT_EQ(nowcast_get(n, 0, &a, &b), STATUS_OK);
  ASSERT_APPROX(a, 42.0, 1e-6);
  ASSERT_APPROX(b, 26.0, 1e-6);
  ASSERT_APPROX(nowcast_multiplier(n, 0), 42.0 / 26.0, 1e-6);

  nowcast_destroy(n);
  TEST_PASS();
}

/*
 * 3. Forgetting = 1.0 (no decay):
 *   alpha = 8 + sum(observed), beta = 8 + sum(expected), mult = alpha / beta.
 */
static void test_nowcast_forgetting_one(void) {
  TEST_START("test_nowcast_forgetting_one");
  NowcastConfig cfg;
  nowcast_config_default(&cfg);
  cfg.forgetting = 1.0;

  Nowcaster *n = nowcast_create(2, &cfg);
  ASSERT_NOT_NULL(n);

  const double exp_vals[3] = {5.0, 12.0, 3.0};
  const int obs_vals[3] = {10, 24, 6};
  double sum_exp = 0.0;
  int sum_obs = 0;

  for (int w = 0; w < 3; w++) {
    ASSERT_EQ(nowcast_update(n, 1, exp_vals[w], obs_vals[w]), STATUS_OK);
    sum_exp += exp_vals[w];
    sum_obs += obs_vals[w];
    double expected_mult = (8.0 + (double)sum_obs) / (8.0 + sum_exp);
    ASSERT_APPROX(nowcast_multiplier(n, 1), expected_mult, 1e-6);
  }

  nowcast_destroy(n);
  TEST_PASS();
}

/* 4. Zero expected and zero observed keeps prior (alpha=8, beta=8, mult=1.0). */
static void test_nowcast_zero_expected_observed(void) {
  TEST_START("test_nowcast_zero_expected_observed");
  Nowcaster *n = nowcast_create(2, NULL);
  ASSERT_NOT_NULL(n);

  ASSERT_EQ(nowcast_update(n, 0, 0.0, 0), STATUS_OK);
  double a = 0.0, b = 0.0;
  ASSERT_EQ(nowcast_get(n, 0, &a, &b), STATUS_OK);
  ASSERT_APPROX(a, 8.0, 1e-6);
  ASSERT_APPROX(b, 8.0, 1e-6);
  ASSERT_APPROX(nowcast_multiplier(n, 0), 1.0, 1e-6);

  nowcast_destroy(n);
  TEST_PASS();
}

/*
 * 5. Clamping with default and custom bounds:
 * Three updates of (exp=10, obs=100) from prior (8, 8) with rho=0.8:
 *   1: a = 0.8*8 + 1.6 + 100 = 108,  b = 0.8*8 + 1.6 + 10 = 18    -> 108/18 = 6.0
 *   2: a = 0.8*108 + 1.6 + 100 = 188, b = 0.8*18 + 1.6 + 10 = 26   -> 188/26 = 7.230769
 *   3: a = 0.8*188 + 1.6 + 100 = 252, b = 0.8*26 + 1.6 + 10 = 32.4 -> 252/32.4 = 7.777778
 * With max_mult=3.0, each reads 3.0.
 * With min_mult=0.5, update (exp=10, obs=0) gives a=8, b=18, ratio=0.4444 -> reads 0.5.
 */
static void test_nowcast_clamping(void) {
  TEST_START("test_nowcast_clamping");

  Nowcaster *def = nowcast_create(1, NULL);
  ASSERT_NOT_NULL(def);
  const double exp_a[3] = {108.0, 188.0, 252.0};
  const double exp_b[3] = {18.0, 26.0, 32.4};
  for (int i = 0; i < 3; i++) {
    ASSERT_EQ(nowcast_update(def, 0, 10.0, 100), STATUS_OK);
    double a = 0.0, b = 0.0;
    ASSERT_EQ(nowcast_get(def, 0, &a, &b), STATUS_OK);
    ASSERT_APPROX(a, exp_a[i], 1e-6);
    ASSERT_APPROX(b, exp_b[i], 1e-6);
    ASSERT_APPROX(nowcast_multiplier(def, 0), exp_a[i] / exp_b[i], 1e-6);
  }
  nowcast_destroy(def);

  NowcastConfig hi_cfg;
  nowcast_config_default(&hi_cfg);
  hi_cfg.max_mult = 3.0;
  Nowcaster *hi = nowcast_create(1, &hi_cfg);
  ASSERT_NOT_NULL(hi);
  for (int i = 0; i < 3; i++) {
    ASSERT_EQ(nowcast_update(hi, 0, 10.0, 100), STATUS_OK);
    ASSERT_APPROX(nowcast_multiplier(hi, 0), 3.0, 1e-6);
  }
  nowcast_destroy(hi);

  NowcastConfig lo_cfg;
  nowcast_config_default(&lo_cfg);
  lo_cfg.min_mult = 0.5;
  Nowcaster *lo = nowcast_create(1, &lo_cfg);
  ASSERT_NOT_NULL(lo);
  ASSERT_EQ(nowcast_update(lo, 0, 10.0, 0), STATUS_OK);
  double a = 0.0, b = 0.0;
  ASSERT_EQ(nowcast_get(lo, 0, &a, &b), STATUS_OK);
  ASSERT_APPROX(a, 8.0, 1e-6);
  ASSERT_APPROX(b, 18.0, 1e-6);
  ASSERT_APPROX(nowcast_multiplier(lo, 0), 0.5, 1e-6);
  nowcast_destroy(lo);

  TEST_PASS();
}

/* 6. Per-stop independence: updating stop 2 does not alter stop 3 or any other stop. */
static void test_nowcast_stop_independence(void) {
  TEST_START("test_nowcast_stop_independence");
  Nowcaster *n = nowcast_create(5, NULL);
  ASSERT_NOT_NULL(n);

  ASSERT_EQ(nowcast_update(n, 2, 10.0, 25), STATUS_OK);
  ASSERT_TRUE(nowcast_multiplier(n, 2) > 1.0);
  ASSERT_APPROX(nowcast_multiplier(n, 3), 1.0, 1e-6);

  double a3 = 0.0, b3 = 0.0;
  ASSERT_EQ(nowcast_get(n, 3, &a3, &b3), STATUS_OK);
  ASSERT_APPROX(a3, 8.0, 1e-6);
  ASSERT_APPROX(b3, 8.0, 1e-6);

  nowcast_destroy(n);
  TEST_PASS();
}

/*
 * 7. Steady-state convergence (deterministic and Poisson-noisy):
 * Fixed point of alpha_{t+1} = 0.8*alpha_t + 0.2*8 + 15 is:
 *   alpha* = 8 + 15 / (1 - 0.8) = 8 + 75 = 83
 *   beta*  = 8 + 10 / (1 - 0.8) = 8 + 50 = 58
 *   mult*  = 83 / 58 = 1.43103448...
 */
static void test_nowcast_steady_state(void) {
  TEST_START("test_nowcast_steady_state");

  Nowcaster *det = nowcast_create(1, NULL);
  ASSERT_NOT_NULL(det);
  for (int w = 0; w < 100; w++) {
    ASSERT_EQ(nowcast_update(det, 0, 10.0, 15), STATUS_OK);
  }
  ASSERT_APPROX(nowcast_multiplier(det, 0), 83.0 / 58.0, 1e-3);
  nowcast_destroy(det);

  Nowcaster *noisy = nowcast_create(1, NULL);
  ASSERT_NOT_NULL(noisy);
  uint64_t seed = 42ULL;
  double sum_mult = 0.0;
  int count = 0;
  for (int window = 1; window <= 400; window++) {
    int obs = (int)demand_poisson_sample(15.0, demand_hash(seed, (uint64_t)window, 0, 41));
    ASSERT_EQ(nowcast_update(noisy, 0, 10.0, obs), STATUS_OK);
    if (window >= 101) {
      sum_mult += nowcast_multiplier(noisy, 0);
      count++;
    }
  }
  double mean_mult = sum_mult / (double)count;
  ASSERT_APPROX(mean_mult, 83.0 / 58.0, 0.10);
  nowcast_destroy(noisy);

  TEST_PASS();
}

/* 8. Error handling and invalid configs. */
static void test_nowcast_errors(void) {
  TEST_START("test_nowcast_errors");

  nowcast_config_default(NULL);
  nowcast_destroy(NULL);

  ASSERT_NULL(nowcast_create(0, NULL));

  NowcastConfig bad;
  nowcast_config_default(&bad);
  bad.prior_strength = 0.0;
  ASSERT_NULL(nowcast_create(4, &bad));
  bad.prior_strength = -1.0;
  ASSERT_NULL(nowcast_create(4, &bad));
  bad.prior_strength = NAN;
  ASSERT_NULL(nowcast_create(4, &bad));

  nowcast_config_default(&bad);
  bad.forgetting = -0.01;
  ASSERT_NULL(nowcast_create(4, &bad));
  bad.forgetting = 1.01;
  ASSERT_NULL(nowcast_create(4, &bad));
  bad.forgetting = NAN;
  ASSERT_NULL(nowcast_create(4, &bad));

  nowcast_config_default(&bad);
  bad.min_mult = 0.0;
  ASSERT_NULL(nowcast_create(4, &bad));
  bad.min_mult = -0.5;
  ASSERT_NULL(nowcast_create(4, &bad));

  nowcast_config_default(&bad);
  bad.min_mult = 2.0;
  bad.max_mult = 1.5;
  ASSERT_NULL(nowcast_create(4, &bad));

  Nowcaster *n = nowcast_create(3, NULL);
  ASSERT_NOT_NULL(n);

  ASSERT_EQ(nowcast_update(NULL, 0, 5.0, 5), STATUS_ERR_NULL);
  ASSERT_EQ(nowcast_update(n, 3, 5.0, 5), STATUS_ERR_INVALID);
  ASSERT_EQ(nowcast_update(n, 0, -1.0, 5), STATUS_ERR_INVALID);
  ASSERT_EQ(nowcast_update(n, 0, NAN, 5), STATUS_ERR_INVALID);
  ASSERT_EQ(nowcast_update(n, 0, INFINITY, 5), STATUS_ERR_INVALID);
  ASSERT_EQ(nowcast_update(n, 0, 5.0, -1), STATUS_ERR_INVALID);

  ASSERT_TRUE(isnan(nowcast_multiplier(NULL, 0)));
  ASSERT_TRUE(isnan(nowcast_multiplier(n, 3)));

  double a = 0.0, b = 0.0;
  ASSERT_EQ(nowcast_get(NULL, 0, &a, &b), STATUS_ERR_NULL);
  ASSERT_EQ(nowcast_get(n, 0, NULL, &b), STATUS_ERR_NULL);
  ASSERT_EQ(nowcast_get(n, 0, &a, NULL), STATUS_ERR_NULL);
  ASSERT_EQ(nowcast_get(n, 3, &a, &b), STATUS_ERR_INVALID);

  nowcast_destroy(n);
  TEST_PASS();
}

int main(void) {
  RUN_TEST(test_nowcast_initial_state);
  RUN_TEST(test_nowcast_two_updates);
  RUN_TEST(test_nowcast_forgetting_one);
  RUN_TEST(test_nowcast_zero_expected_observed);
  RUN_TEST(test_nowcast_clamping);
  RUN_TEST(test_nowcast_stop_independence);
  RUN_TEST(test_nowcast_steady_state);
  RUN_TEST(test_nowcast_errors);
  return test_summary();
}
