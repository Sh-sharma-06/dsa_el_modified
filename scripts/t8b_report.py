"""Render the measured section from the six archived Stage 5 summaries."""
import csv
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCENARIOS = ("normal", "rain-event", "surge")
BASELINES = ("fixed_equal", "greedy_marginal_ma")
POLICIES = (
    "fixed_equal", "fixed_proportional", "greedy_marginal_ma",
    "greedy_marginal_ma_nowcast", "greedy_queue_ma", "greedy_queue_ma_nowcast",
)


def render():
    tables = []
    comparisons = 0
    for baseline in BASELINES:
        suffix = "" if baseline == "fixed_equal" else f"_vs_{baseline}"
        tables.append(f"### Reference policy `{baseline}`")
        for scenario in SCENARIOS:
            name = f"summary_{scenario}{suffix}.csv"
            with (ROOT / "docs" / "raw" / name).open(newline="") as source:
                rows = list(csv.DictReader(source))
            if sorted(r["policy"] for r in rows) != sorted(POLICIES):
                raise ValueError(f"{name}: expected one row for each study policy")
            cells = [
                f"**{scenario}** ([source CSV](raw/{name}))", "",
                "| Policy | Paired difference (s) | 95% CI (s) | Wins/ties/losses | Outcome |",
                "|---|---:|---|---|---|",
            ]
            for r in rows:
                counts = [int(r[k]) for k in ("wins", "ties", "losses")]
                mean, lo, hi = (float(r[k]) for k in ("diff_mean", "ci_lo", "ci_hi"))
                if (int(r["n"]) != 30 or min(counts) < 0 or sum(counts) != 30
                        or not all(math.isfinite(x) for x in (mean, lo, hi))
                        or not lo <= mean <= hi):
                    raise ValueError(f"{name}: invalid paired summary for {r['policy']}")
                significant = hi < 0 or lo > 0
                if r["significant"] != str(significant).lower():
                    raise ValueError(f"{name}: inconsistent CI and significance flag")
                outcome = "significant" if significant else "inconclusive"
                if r["policy"] == baseline:
                    if counts != [0, 30, 0] or (mean, lo, hi) != (0, 0, 0):
                        raise ValueError(f"{name}: unexpected reference row")
                    outcome = "reference"
                else:
                    comparisons += 1
                cells.append(f"| {r['policy']} | {r['diff_mean']} | [{r['ci_lo']}, {r['ci_hi']}] "
                             f"| {'/'.join(map(str, counts))} | {outcome} |")
            tables.append("\n".join(cells))
    return f"{comparisons} non-self paired comparisons.\n\n" + "\n\n".join(tables) + "\n"


if __name__ == "__main__":
    report = ROOT / "docs" / "part8b_results.md"
    marker = "## Measured outcomes\n"
    intro, found, _ = report.read_text(encoding="utf-8").partition(marker)
    if not found:
        raise SystemExit("Could not locate the measured outcomes section")
    try:
        results = render()
    except (OSError, ValueError, KeyError) as exc:
        raise SystemExit(str(exc))
    report.write_text(intro + marker + "\n" + results, encoding="utf-8")
