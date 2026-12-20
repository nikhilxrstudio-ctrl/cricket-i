"""Task 11 Read-Only Audits:
1. Match-level clustered bootstrap & empirical baseline comparison for live-t20-chase-v1.
2. Read-only audit of the 9 cross-source duplicate pairs & pending finalization matches.

Never modifies models, database rows, or historical predictions.
"""

from __future__ import annotations

import json
import pickle
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from predictions.train_and_backtest import evaluate_predictions

OUTPUT_LIVE_PATH = REPO_ROOT / "data" / "reports" / "task11_live_t20_clustered_audit.json"
OUTPUT_DATA_GAPS_PATH = REPO_ROOT / "data" / "reports" / "task11_duplicate_and_pending_audit.json"

FEATURES = ["runs_required", "balls_remaining", "wickets_remaining", "crr", "rrr", "target_f"]
KNOWN_DUP_PAIRS = [
    (2778, 23748),
    (2777, 23752),
    (2776, 23751),
    (23645, 23754),
    (23642, 23646),
    (1333, 23640),
    (2065, 23639),
    (2589, 23641),
    (2064, 23638),
]


def load_chase_df() -> pd.DataFrame:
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
    return df


def audit_live_t20_clustered(n_boot: int = 500, seed: int = 42) -> Dict[str, Any]:
    df = load_chase_df()
    cutoff = date(2024, 4, 25)
    tr = df[df["match_date"] < cutoff].copy()
    te = df[df["match_date"] >= cutoff].copy()

    train_mids = set(tr["match_id"].tolist())
    test_mids = set(te["match_id"].tolist())
    overlap = train_mids & test_mids

    X_test = te[FEATURES].to_numpy(dtype=np.float64)
    y_test = te["chase_won"].to_numpy(dtype=np.int32)
    mids_test = te["match_id"].to_numpy()

    with open(REPO_ROOT / "data" / "models" / "live_t20_chase_model.pkl", "rb") as f:
        artifact = pickle.load(f)
    model = artifact["model"]
    probs = np.clip(model.predict_proba(X_test)[:, 1], 1e-6, 1.0 - 1e-6)

    # Simple empirical baseline: chasing team win rate from train split only (constant prior).
    train_prior = float(np.mean(tr["chase_won"].to_numpy(dtype=np.float64)))
    baseline_probs = np.full_like(probs, train_prior, dtype=np.float64)

    # Simple rule baseline: predict chase wins iff CRR >= RRR
    crr_rrr_pred = (te["crr"].to_numpy() >= te["rrr"].to_numpy()).astype(np.int32)
    crr_rrr_acc = round(float(np.mean(crr_rrr_pred == y_test)), 4)

    model_metrics = evaluate_predictions(y_test, probs)
    baseline_metrics = evaluate_predictions(y_test, baseline_probs)

    # Match-level clustered bootstrap (resampling ENTIRE matches, not individual states).
    unique_test_mids = np.array(sorted(test_mids))
    mid_to_indices: Dict[int, List[int]] = {}
    for idx, mid in enumerate(mids_test):
        mid_to_indices.setdefault(int(mid), []).append(idx)
    mid_to_arr = {m: np.array(idxs, dtype=np.int32) for m, idxs in mid_to_indices.items()}

    rng = np.random.default_rng(seed)
    boot_acc = []
    boot_ll = []
    boot_brier = []
    for _ in range(n_boot):
        sampled_mids = rng.choice(unique_test_mids, size=len(unique_test_mids), replace=True)
        idxs = np.concatenate([mid_to_arr[int(m)] for m in sampled_mids])
        yt = y_test[idxs]
        pr = probs[idxs]
        boot_acc.append(float(np.mean((pr >= 0.5).astype(int) == yt)))
        boot_ll.append(float(-np.mean(yt * np.log(pr) + (1 - yt) * np.log(1 - pr))))
        boot_brier.append(float(np.mean((pr - yt) ** 2)))

    def ci95(arr: List[float]) -> List[float]:
        return [round(float(np.percentile(arr, 2.5)), 4), round(float(np.percentile(arr, 97.5)), 4)]

    bins = np.linspace(0.0, 1.0, 11)
    cal_buckets = []
    for i in range(10):
        lo, hi = bins[i], bins[i + 1]
        mask = (probs >= lo) & (probs < hi if i < 9 else probs <= hi)
        if np.any(mask):
            cal_buckets.append(
                {
                    "range": f"{lo:.1f}-{hi:.1f}",
                    "count": int(np.sum(mask)),
                    "meanPred": round(float(np.mean(probs[mask])), 4),
                    "actualWinRate": round(float(np.mean(y_test[mask])), 4),
                }
            )

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": "live-t20-chase-v1",
        "leakageCheck": {
            "uniqueMatchesTotal": int(df["match_id"].nunique()),
            "uniqueTrainMatches": len(train_mids),
            "uniqueTestMatches": len(test_mids),
            "matchIdOverlapCount": len(overlap),
            "cutoffDate": str(cutoff),
            "trainStates": len(tr),
            "testStates": len(te),
        },
        "modelOutOfSample": model_metrics,
        "empiricalTrainPriorBaseline": {
            "chasingWinPrior": round(train_prior, 4),
            "metrics": baseline_metrics,
        },
        "simpleCrrVsRrrRuleBaseline": {
            "rule": "predict chase wins iff CRR >= RRR",
            "accuracy": crr_rrr_acc,
        },
        "matchLevelClusteredBootstrap": {
            "iterations": n_boot,
            "clustersResampled": len(unique_test_mids),
            "accuracyCI95": ci95(boot_acc),
            "logLossCI95": ci95(boot_ll),
            "brierCI95": ci95(boot_brier),
        },
        "calibrationBuckets": cal_buckets,
    }
    OUTPUT_LIVE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_LIVE_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    return report


def audit_duplicates_and_pending() -> Dict[str, Any]:
    with get_connection() as conn:
        cur = conn.cursor()
        dup_details = []
        for id_a, id_b in KNOWN_DUP_PAIRS:
            cur.execute(
                """
                SELECT m.id, m.source_id, ds.code AS source_code, m.match_date, m.format,
                       m.lifecycle_status, m.match_status,
                       t1.name AS team1, t2.name AS team2,
                       (SELECT COUNT(*) FROM match_deliveries d WHERE d.match_id = m.id) AS deliveries,
                       (SELECT COUNT(*) FROM match_innings i WHERE i.match_id = m.id) AS innings,
                       (SELECT COUNT(*) FROM match_predictions p WHERE p.match_id = m.id) AS predictions
                FROM matches m
                JOIN data_sources ds ON ds.id = m.source_id
                JOIN teams t1 ON t1.id = m.team1_id
                JOIN teams t2 ON t2.id = m.team2_id
                WHERE m.id IN (%s, %s)
                ORDER BY m.source_id ASC, m.id ASC
                """,
                (id_a, id_b),
            )
            rows = [dict(r) for r in cur.fetchall()]
            dup_details.append({"pairIds": [id_a, id_b], "records": rows})

        cur.execute(
            """
            SELECT m.id, m.source_id, ds.code AS source_code, m.match_date, m.format,
                   m.lifecycle_status, m.finalization_status, m.finalization_retries,
                   m.match_status, t1.name AS team1, t2.name AS team2,
                   (SELECT COUNT(*) FROM match_innings i WHERE i.match_id = m.id) AS innings,
                   (SELECT COUNT(*) FROM match_deliveries d WHERE d.match_id = m.id) AS deliveries
            FROM matches m
            JOIN data_sources ds ON ds.id = m.source_id
            JOIN teams t1 ON t1.id = m.team1_id
            JOIN teams t2 ON t2.id = m.team2_id
            WHERE m.lifecycle_status IN ('COMPLETED_PENDING_DETAILS', 'FINAL_SCORECARD_PENDING')
            ORDER BY m.match_date DESC, m.id DESC
            """
        )
        pending_rows = [dict(r) for r in cur.fetchall()]

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "mode": "read_only_no_deletes_no_merges",
        "duplicatePairsAudited": len(KNOWN_DUP_PAIRS),
        "duplicatePairs": dup_details,
        "pendingFinalizationCount": len(pending_rows),
        "pendingFinalizationMatches": pending_rows,
    }
    OUTPUT_DATA_GAPS_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_DATA_GAPS_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, default=str)
    return report


if __name__ == "__main__":
    live_rep = audit_live_t20_clustered(n_boot=500)
    print("LIVE_T20_AUDIT:", json.dumps({
        "overlap": live_rep["leakageCheck"]["matchIdOverlapCount"],
        "uniqueTestMatches": live_rep["leakageCheck"]["uniqueTestMatches"],
        "acc": live_rep["modelOutOfSample"]["accuracy"],
        "accCI95": live_rep["matchLevelClusteredBootstrap"]["accuracyCI95"],
        "ll": live_rep["modelOutOfSample"]["logLoss"],
        "llCI95": live_rep["matchLevelClusteredBootstrap"]["logLossCI95"],
        "brier": live_rep["modelOutOfSample"]["brierScore"],
        "brierCI95": live_rep["matchLevelClusteredBootstrap"]["brierCI95"],
        "baselinePriorAcc": live_rep["empiricalTrainPriorBaseline"]["metrics"]["accuracy"],
        "crrRrrRuleAcc": live_rep["simpleCrrVsRrrRuleBaseline"]["accuracy"],
    }, indent=2))
    gap_rep = audit_duplicates_and_pending()
    print("DATA_GAPS_AUDIT:", json.dumps({
        "duplicatePairsAudited": gap_rep["duplicatePairsAudited"],
        "pendingFinalizationCount": gap_rep["pendingFinalizationCount"],
    }, indent=2))
