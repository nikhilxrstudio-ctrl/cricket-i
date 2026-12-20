"""Task 17 — Live 80% Research Track: T20 Phase Audit + Live T20 v2 Candidate + Live ODI Chase Model v1 Candidate.

STRICT PROTECTION:
- NEVER modifies or overwrites live_t20_chase_model.pkl or match_winner_model.pkl.
- Saves all new candidates under data/models/candidates/ ONLY.
- Zero match-ID leakage across chronological train/test splits.
"""

from __future__ import annotations

import hashlib
import json
import pickle
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from xgboost import XGBClassifier

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from predictions.train_and_backtest import evaluate_predictions

REPORTS_DIR = REPO_ROOT / "data" / "reports"
CAND_DIR = REPO_ROOT / "data" / "models" / "candidates"

BASE_FEATS = ["runs_required", "balls_remaining", "wickets_remaining", "crr", "rrr", "target_f"]
V2_FEATS = BASE_FEATS + ["crr_minus_rrr", "runs_per_wicket", "balls_per_wicket", "progress_pct"]


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def load_chase_states(fmt: str, max_balls: int, checkpoints: List[int], min_inn1: int, max_inn1: int) -> pd.DataFrame:
    cp_str = ",".join(str(c) for c in checkpoints)
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(
            f"""
            WITH chases AS (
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
              WHERE UPPER(m.format) = UPPER(%s)
                AND m.winner_id IS NOT NULL
                AND m.is_live = false
                AND i1.total_runs BETWEEN %s AND %s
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
              FROM chases tc
              JOIN match_deliveries d ON d.innings_id = tc.inn2_id
            )
            SELECT DISTINCT ON (match_id, legal_ball_no)
              match_id, match_date, target, chase_won, legal_ball_no, cum_runs, cum_wkts
            FROM cum_balls
            WHERE is_legal_delivery = true
              AND legal_ball_no IN ({cp_str})
              AND cum_runs < target
              AND cum_wkts < 10
            ORDER BY match_id, legal_ball_no, cum_runs DESC
            """,
            (fmt, min_inn1, max_inn1),
        )
        rows = [dict(r) for r in cur.fetchall()]

    df = pd.DataFrame(rows)
    if df.empty:
        return df
    df["runs_required"] = (df["target"] - df["cum_runs"]).astype(float)
    df["balls_remaining"] = (max_balls - df["legal_ball_no"]).astype(float)
    df["wickets_remaining"] = (10 - df["cum_wkts"]).astype(float)
    df["crr"] = df["cum_runs"] / (df["legal_ball_no"] / 6.0)
    df["rrr"] = df["runs_required"] / np.maximum(df["balls_remaining"] / 6.0, 1e-6)
    df["target_f"] = df["target"].astype(float)
    # Engineered pressure / resource features (zero future leakage!)
    df["crr_minus_rrr"] = df["crr"] - df["rrr"]
    df["runs_per_wicket"] = df["runs_required"] / np.maximum(df["wickets_remaining"], 1.0)
    df["balls_per_wicket"] = df["balls_remaining"] / np.maximum(df["wickets_remaining"], 1.0)
    df["progress_pct"] = df["legal_ball_no"].astype(float) / float(max_balls)
    return df


def main() -> None:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    CAND_DIR.mkdir(parents=True, exist_ok=True)
    cutoff = date(2024, 4, 25)

    # 1. Live T20 Audit + V2 Candidate (XGB + LGBM blend with richer state features)
    print("Loading T20 chase states...")
    t20 = load_chase_states("T20", 120, [36, 48, 60, 72, 81, 90, 102, 108, 114], 80, 280)
    tr_t20 = t20[t20["match_date"] < cutoff].copy()
    te_t20 = t20[t20["match_date"] >= cutoff].copy()
    assert len(set(tr_t20["match_id"]) & set(te_t20["match_id"])) == 0

    with open(REPO_ROOT / "data" / "models" / "live_t20_chase_model.pkl", "rb") as f:
        champ_art = pickle.load(f)
    champ_t20 = champ_art["model"]
    y_te_t20 = te_t20["chase_won"].to_numpy(dtype=int)
    p_champ_t20 = champ_t20.predict_proba(te_t20[BASE_FEATS].to_numpy(dtype=float))[:, 1]
    m_champ_t20 = evaluate_predictions(y_te_t20, p_champ_t20)

    xgb_v2 = XGBClassifier(
        n_estimators=320, max_depth=4, learning_rate=0.035, subsample=0.85,
        colsample_bytree=0.85, reg_lambda=6.0, eval_metric="logloss", n_jobs=-1, random_state=42,
    ).fit(tr_t20[V2_FEATS].to_numpy(dtype=float), tr_t20["chase_won"].to_numpy(dtype=int))
    lgb_v2 = LGBMClassifier(
        n_estimators=320, max_depth=5, learning_rate=0.035, subsample=0.85,
        colsample_bytree=0.85, reg_lambda=6.0, random_state=42, verbose=-1, n_jobs=-1,
    ).fit(tr_t20[V2_FEATS].to_numpy(dtype=float), tr_t20["chase_won"].to_numpy(dtype=int))
    p_v2_t20 = 0.5 * xgb_v2.predict_proba(te_t20[V2_FEATS].to_numpy(dtype=float))[:, 1] + 0.5 * lgb_v2.predict_proba(te_t20[V2_FEATS].to_numpy(dtype=float))[:, 1]
    m_v2_t20 = evaluate_predictions(y_te_t20, p_v2_t20)

    t20_v2_path = CAND_DIR / "cand_task17_live_t20_v2_ensemble.pkl"
    with open(t20_v2_path, "wb") as f:
        pickle.dump({"features": V2_FEATS, "xgb": xgb_v2, "lgbm": lgb_v2}, f)

    # T20 phase breakdown (Powerplay end, Middle, Death)
    t20_phases = {}
    for pname, cond in [
        ("powerplay_end_ov6", te_t20["legal_ball_no"] == 36),
        ("middle_ov8_to_ov15", te_t20["legal_ball_no"].isin([48, 60, 72, 81, 90])),
        ("death_ov17_to_ov19", te_t20["legal_ball_no"].isin([102, 108, 114])),
        ("wkts_rem_8_to_10", te_t20["wickets_remaining"] >= 8),
        ("wkts_rem_5_to_7", (te_t20["wickets_remaining"] >= 5) & (te_t20["wickets_remaining"] <= 7)),
        ("wkts_rem_1_to_4", te_t20["wickets_remaining"] <= 4),
    ]:
        mask = cond.to_numpy()
        if np.any(mask):
            t20_phases[pname] = {
                "states": int(np.sum(mask)),
                "champ_v1": evaluate_predictions(y_te_t20[mask], p_champ_t20[mask]),
                "cand_v2_ens": evaluate_predictions(y_te_t20[mask], p_v2_t20[mask]),
            }

    # 2. Separate Live ODI Chase Model v1 Candidate (300 balls!)
    print("Loading ODI chase states...")
    odi = load_chase_states("ODI", 300, [60, 90, 120, 150, 180, 210, 240, 270, 288], 120, 450)
    odi_report: Dict[str, Any] = {"status": "NO_DATA"}
    if not odi.empty:
        tr_odi = odi[odi["match_date"] < cutoff].copy()
        te_odi = odi[odi["match_date"] >= cutoff].copy()
        assert len(set(tr_odi["match_id"]) & set(te_odi["match_id"])) == 0
        if len(tr_odi) >= 500 and len(te_odi) >= 200:
            xgb_odi = XGBClassifier(
                n_estimators=260, max_depth=4, learning_rate=0.04, subsample=0.85,
                colsample_bytree=0.85, reg_lambda=6.0, eval_metric="logloss", n_jobs=-1, random_state=42,
            ).fit(tr_odi[V2_FEATS].to_numpy(dtype=float), tr_odi["chase_won"].to_numpy(dtype=int))
            p_odi = xgb_odi.predict_proba(te_odi[V2_FEATS].to_numpy(dtype=float))[:, 1]
            y_odi = te_odi["chase_won"].to_numpy(dtype=int)
            m_odi = evaluate_predictions(y_odi, p_odi)

            odi_path = CAND_DIR / "cand_task17_live_odi_chase_v1.pkl"
            with open(odi_path, "wb") as f:
                pickle.dump({"features": V2_FEATS, "model": xgb_odi, "format": "ODI"}, f)

            odi_phases = {}
            for pname, cond in [
                ("early_ov10_to_ov20", te_odi["legal_ball_no"].isin([60, 90, 120])),
                ("middle_ov25_to_ov40", te_odi["legal_ball_no"].isin([150, 180, 210, 240])),
                ("death_ov45_to_ov48", te_odi["legal_ball_no"].isin([270, 288])),
            ]:
                mask = cond.to_numpy()
                if np.any(mask):
                    odi_phases[pname] = {"states": int(np.sum(mask)), "metrics": evaluate_predictions(y_odi[mask], p_odi[mask])}

            odi_report = {
                "status": "TRAINED_CANDIDATE",
                "artifactPath": str(odi_path.relative_to(REPO_ROOT)),
                "artifactSha256": sha256_file(odi_path),
                "uniqueTrainMatches": int(tr_odi["match_id"].nunique()),
                "uniqueTestMatches": int(te_odi["match_id"].nunique()),
                "trainStates": int(len(tr_odi)),
                "testStates": int(len(te_odi)),
                "matchIdOverlap": 0,
                "overallOutOfSample": m_odi,
                "byPhase": odi_phases,
                "target80PctReached": bool(m_odi["accuracy"] >= 0.80),
            }

    out = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "cutoff": str(cutoff),
        "liveT20": {
            "uniqueTrainMatches": int(tr_t20["match_id"].nunique()),
            "uniqueTestMatches": int(te_t20["match_id"].nunique()),
            "trainStates": int(len(tr_t20)),
            "testStates": int(len(te_t20)),
            "matchIdOverlap": 0,
            "championV1": m_champ_t20,
            "candidateV2Ensemble": {
                "artifactPath": str(t20_v2_path.relative_to(REPO_ROOT)),
                "artifactSha256": sha256_file(t20_v2_path),
                "metrics": m_v2_t20,
                "deltaVsChampion": {
                    "accuracy": round(m_v2_t20["accuracy"] - m_champ_t20["accuracy"], 4),
                    "logLoss": round(m_v2_t20["logLoss"] - m_champ_t20["logLoss"], 4),
                    "brierScore": round(m_v2_t20["brierScore"] - m_champ_t20["brierScore"], 4),
                    "ece": round(m_v2_t20["ece"] - m_champ_t20["ece"], 4),
                },
            },
            "byPhaseAndWickets": t20_phases,
            "target80PctReached": bool(m_v2_t20["accuracy"] >= 0.80),
        },
        "liveOdi": odi_report,
    }
    with open(REPORTS_DIR / "task17_live_candidate_comparison.json", "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)

    print("TASK17_LIVE_DONE:", json.dumps({
        "t20_champ_v1": m_champ_t20["accuracy"],
        "t20_cand_v2": m_v2_t20["accuracy"],
        "t20_v2_delta": out["liveT20"]["candidateV2Ensemble"]["deltaVsChampion"],
        "odi_status": odi_report.get("status"),
        "odi_overall": odi_report.get("overallOutOfSample"),
        "odi_test_matches": odi_report.get("uniqueTestMatches"),
    }, indent=2))


if __name__ == "__main__":
    main()
