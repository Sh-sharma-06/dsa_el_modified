"""Fit a synthetic weekday queue model using Bengaluru GTFS scheduled arrivals."""
import csv
import json
import math
import random
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FEED = ROOT / "data/bmtc-gtfs"
PUBLIC = ROOT / "frontend/public"
WINDOWS = {"morning": (7, 10), "offpeak": (12, 15), "evening": (17, 20)}


def rows(name):
    with (FEED / (name + ".txt")).open(encoding="utf-8-sig", newline="") as stream:
        yield from csv.DictReader(stream)


services = {r["service_id"] for r in rows("calendar") if r["wednesday"] == "1"}
trips = {r["trip_id"] for r in rows("trips") if r["service_id"] in services}
names = {r["stop_id"]: r["stop_name"] for r in rows("stops")}
counts = Counter()
for row in rows("stop_times"):
    if row["trip_id"] not in trips or not row["arrival_time"]:
        continue
    hour = int(row["arrival_time"].split(":")[0])
    for period, (start, end) in WINDOWS.items():
        if start <= hour < end:
            counts[names[row["stop_id"]], period] += 1
            break

rng = random.Random(42)
stops = sorted(json.loads((PUBLIC / "bmtc-stop-points.json").read_text(encoding="utf-8")))
rng.shuffle(stops)
split = int(0.8 * len(stops))
predictions = {}
errors = []
for period in WINDOWS:
    # Scenario assumption: busier stops attract more passengers during office peaks.
    # Fit one linear regression per period to synthetic queue observations.
    def feature(stop):
        return math.log1p(counts[stop, period] / 3)

    def observation(x):
        base, slope = {"morning": (8, 10), "evening": (9, 11), "offpeak": (3, 4)}[period]
        return max(0, round(rng.gauss(base + slope*x, math.sqrt(base+slope*x))))

    train = [(feature(s), observation(feature(s))) for s in stops[:split] if counts[s, period]]
    mx = sum(x for x, y in train) / len(train)
    my = sum(y for x, y in train) / len(train)
    slope = sum((x-mx)*(y-my) for x,y in train) / sum((x-mx)**2 for x,y in train)
    intercept = my - slope*mx
    predictions[period] = {s: max(0, round(intercept+slope*feature(s))) if counts[s, period] else 0 for s in stops}
    for s in stops[split:]:
        if counts[s, period]:
            errors.append(abs(predictions[period][s]-observation(feature(s))))
    print(period, len(train), "training stops", "intercept", round(intercept,2), "slope", round(slope,2))

(ROOT / "frontend/src/peakCrowds.json").write_text(json.dumps(predictions, ensure_ascii=False), encoding="utf-8")
print(len(stops), "planner stops;", len(errors), "held-out synthetic examples; MAE", round(sum(errors)/len(errors),2))
