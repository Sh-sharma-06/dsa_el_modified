"""Train an independent stop-level model using MTA automatic passenger counter estimates."""
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import joblib
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error

ROOT = Path(__file__).resolve().parents[1] / "data"
SOURCE = "https://data.ny.gov/resource/fvdm-uavx.csv"
CSV = ROOT / "mta_b1_2025.csv"


def download():
    parts = []
    for start, end in [("2025-01", "2025-07"), ("2025-07", "2026-01")]:
        query = urlencode({
            "$where": f"route_id='B1' AND direction_id='0' AND month >= '{start}-01' "
                      f"AND month < '{end}-01' AND estimated_ridership IS NOT NULL",
            "$limit": 50000,
            "$order": "month,weekday,hour,stop_sequence",
        })
        with urlopen(SOURCE + "?" + query, timeout=90) as response:
            rows = pd.read_csv(response)
        if len(rows) >= 50000:
            raise ValueError("Query reached the API row limit")
        parts.append(rows)
    data = pd.concat(parts, ignore_index=True)
    data["month"] = data.month.str[:7]
    if set(data.month) != {f"2025-{m:02d}" for m in range(1, 13)}:
        raise ValueError("Incomplete month coverage")
    if data.duplicated(["month", "weekday", "hour", "stop_id"]).any():
        raise ValueError("Duplicate stop-hour observations")
    data.to_csv(CSV, index=False)
    return data


def train(data):
    # Predict monthly stop-hour boarding estimates. Hold out the last quarter.
    train_rows = data.month < "2025-10"
    features = pd.get_dummies(data[["weekday", "hour", "stop_id"]], columns=["weekday", "stop_id"])
    target = data.estimated_ridership
    model = RandomForestRegressor(n_estimators=30, max_depth=18, min_samples_leaf=3,
                                  random_state=42, n_jobs=2)
    model.fit(features[train_rows], target[train_rows])
    prediction = model.predict(features[~train_rows])
    metrics = dict(source=SOURCE, route="B1", direction=0, months=12, rows=len(data),
                   stops=data.stop_id.nunique(), train_rows=int(train_rows.sum()),
                   test_rows=int((~train_rows).sum()), test_period="October-December 2025",
                   mae=mean_absolute_error(target[~train_rows], prediction))
    joblib.dump(model, ROOT / "mta_b1_rf.joblib", compress=3)
    (ROOT / "mta_b1_metrics.json").write_text(json.dumps(metrics, indent=2))
    print(metrics)


if __name__ == "__main__":
    train(download())
