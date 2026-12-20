"""Train & validate dedicated Live T20 2nd-Innings Chasing Win-Probability Model (live-t20-chase-v1)."""
import hashlib
import json
import pickle
import sys
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from xgboost import XGBClassifier

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from predictions.train_and_backtest import evaluate_predictions

REPO_ROOT = Path(__file__).resolve().parents[2]
MODELS_DIR = REPO_ROOT / "data" / "models"
REPORTS_DIR = REPO_ROOT / "data" / "reports"
MODEL_VERSION = "live-t20-chase-v1"
FEATURES = ["runs_required", "balls_remaining", "wickets_remaining", "crr", "rrr", "target_f"]


def main() -> None:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                WITH t20_chases AS (
                  SELECT
                    m.id AS match_id,
                    m.match_date,
                    m.winner_id,
                    i1.total_runs + 1 AS target,
                    i2.id AS inn2_id,
                    i2.batting_team_id AS chase_team_id
                  FROM matches m
                  JOIN match_innings i1 ON i1.match_id = m.id AND i1.innings_number = 1
                  JOIN match_innings i2 ON i2.match_id = m.id AND i2.innings_number = 2
                  WHERE m.format = 'T20'
                    AND m.winner_id IS NOT NULL
                    AND m.is_live = false
                    AND i1.total_runs BETWEEN 80 AND 280
                ),
                cum_balls AS (
                  SELECT
                    tc.match_id,
                    tc.match_date,
                    tc.target,
                    CASE WHEN tc.winner_id = tc.chase_team_id THEN 1 ELSE 0 END AS chase_won,
                    d.is_legal_delivery,
                    SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END)
                      OVER (PARTITION BY tc.match_id ORDER BY d.over_number, d.delivery_number, d.id) AS legal_ball_no,
                    SUM(d.runs_total)
                      OVER (PARTITION BY tc.match_id ORDER BY d.over_number, d.delivery_number, d.id) AS cum_runs,
                    SUM(CASE WHEN d.is_wicket THEN 1 ELSE 0 END)
                      OVER (PARTITION BY tc.match_id ORDER BY d.over_number, d.delivery_number, d.id) AS cum_wkts
                  FROM t20_chases tc
                  JOIN match_deliveries d ON d.innings_id = tc.inn2_id
                )
                SELECT DISTINCT ON (match_id, legal_ball_no)
                  match_id, match_date, target, chase_won, legal_ball_no, cum_runs, cum_wkts
                FROM cum_balls
                WHERE is_legal_delivery = true
                  AND legal_ball_no IN (36, 48, 60, 72, 81, 90, 102, 108, 114)
                  AND cum_runs < target
                  AND cum_wkts < 10
                ORDER BY match_id, legal_ball_no, cum_runs DESC
                """
            )
            rows = [dict(r) for r in cur.fetchall()]

    df = pd.DataFrame(rows)
    df["runs_required"] = (df["target"] - df["cum_runs"]).astype(float)
    df["balls_remaining"] = (120 - df["legal_ball_no"]).astype(float)
    df["wickets_remaining"] = (10 - df["cum_wkts"]).astype(float)
    df["crr"] = df["cum_runs"] / (df["legal_ball_no"] / 6.0)
    df["rrr"] = df["runs_required"] / (df["balls_remaining"] / 6.0)
    df["target_f"] = df["target"].astype(float)

    cutoff = date(2024, 4, 25)
    tr = df[df["match_date"] < cutoff]
    te = df[df["match_date"] >= cutoff]

    assert len(set(tr["match_id"]) & set(te["match_id"])) == 0

    clf = XGBClassifier(
        n_estimators=260,
        max_depth=4,
        learning_rate=0.04,
        subsample=0.85,
        colsample_bytree=0.85,
        reg_lambda=5.0,
        eval_metric="logloss",
        n_jobs=-1,
        random_state=42,
    ).fit(tr[FEATURES].to_numpy(dtype=float), tr["chase_won"].to_numpy(dtype=int))

    p_te = clf.predict_proba(te[FEATURES].to_numpy(dtype=float))[:, 1]
    y_te = te["chase_won"].to_numpy(dtype=int)

    overall = evaluate_predictions(y_te, p_te)
    by_stage = {}
    for ball in [36, 48, 60, 72, 81, 90, 102, 108, 114]:
        m = (te["legal_ball_no"] == ball).to_numpy()
        if np.any(m):
            by_stage[f"{ball}_balls"] = evaluate_predictions(y_te[m], p_te[m])

    artifact_path = MODELS_DIR / "live_t20_chase_model.pkl"
    with open(artifact_path, "wb") as f:
        pickle.dump(
            {
                "modelVersion": MODEL_VERSION,
                "features": FEATURES,
                "model": clf,
                "trainCutoff": "< 2024-04-25",
                "trainStates": len(tr),
                "testStates": len(te),
                "outOfSampleMetrics": overall,
            },
            f,
        )

    sha = hashlib.sha256(artifact_path.read_bytes()).hexdigest()
    adkr_state = np.array([[34.0, 39.0, 10.0, 111.0 / 13.5, 34.0 / 6.5, 145.0]], dtype=float)
    adkr_prob = round(float(clf.predict_proba(adkr_state)[0, 1]) * 100.0, 1)

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": MODEL_VERSION,
        "artifactPath": "data/models/live_t20_chase_model.pkl",
        "artifactSha256": sha,
        "features": FEATURES,
        "uniqueMatches": int(df["match_id"].nunique()),
        "totalStates": len(df),
        "trainStates": len(tr),
        "testStates": len(te),
        "overallOutOfSample": overall,
        "byStageOutOfSample": by_stage,
        "adkrScreenshotReplayPct": {"adkr": adkr_prob, "gulfGiants": round(100.0 - adkr_prob, 1)},
    }
    with open(REPORTS_DIR / "task10_live_t20_validation.json", "w") as f:
        json.dump(report, f, indent=2)

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
