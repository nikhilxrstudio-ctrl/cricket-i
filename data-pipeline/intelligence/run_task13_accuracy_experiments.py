"""Task 13 — Rolling-Origin Chronological Validation & Candidate Feature Ablation.

Guarantees:
- Reuses existing feature_engineering.build_leakage_free_dataset_v2 (zero duplicate logic).
- NEVER modifies or overwrites match_winner_model.pkl or live_t20_chase_model.pkl.
- Evaluates identical match populations across all ablations.
- Honestly reports insufficient historical coverage for Gemini-extracted facts.
"""

from __future__ import annotations

import json
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pandas as pd
from xgboost import XGBClassifier

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from predictions.feature_engineering import (
    FEATURE_COLUMNS_V2,
    build_leakage_free_dataset_v2,
    load_chronological_matches,
    load_player_match_stats_by_match,
)
from predictions.train_and_backtest import evaluate_predictions

OUTPUT_PATH = REPO_ROOT / "data" / "reports" / "task13_accuracy_experiments.json"

PLAYER_SQUAD_FEATS = [
    "t1_squad_bat_strength",
    "t2_squad_bat_strength",
    "t1_squad_bowl_strength",
    "t2_squad_bowl_strength",
    "squad_strength_diff",
    "t1_top3_bat",
    "t2_top3_bat",
    "t1_top3_econ",
    "t2_top3_econ",
    "t1_squad_exp",
    "t2_squad_exp",
]
VENUE_HOME_FEATS = [
    "venue_bat_first_win_rate",
    "venue_avg_first_inn",
    "venue_samples",
    "t1_is_home",
    "t2_is_home",
]
FORM_H2H_FEATS = [
    "t1_win_rate_3",
    "t1_win_rate_5",
    "t1_win_rate_10",
    "t2_win_rate_3",
    "t2_win_rate_5",
    "t2_win_rate_10",
    "win_rate_diff_10",
    "t1_avg_runs_10",
    "t2_avg_runs_10",
    "avg_runs_diff_10",
    "t1_avg_conceded_10",
    "t2_avg_conceded_10",
    "t1_net_runs_10",
    "t2_net_runs_10",
    "t1_bat_first_wr",
    "t1_chase_wr",
    "t2_bat_first_wr",
    "t2_chase_wr",
    "h2h_t1_rate_shrunk",
    "h2h_samples",
]
ELO_FORMAT_FEATS = [
    "t1_elo",
    "t2_elo",
    "elo_diff",
    "elo_win_prob",
    "is_t20",
    "is_odi",
    "is_test",
]


def fit_eval_xgb(df_tr: pd.DataFrame, df_te: pd.DataFrame, cols: List[str]) -> Dict[str, Any]:
    X_tr = df_tr[cols].to_numpy(dtype=np.float64)
    y_tr = df_tr["target_t1_win"].to_numpy(dtype=np.int32)
    X_te = df_te[cols].to_numpy(dtype=np.float64)
    y_te = df_te["target_t1_win"].to_numpy(dtype=np.int32)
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
    )
    clf.fit(X_tr, y_tr)
    p_te = clf.predict_proba(X_te)[:, 1]
    return evaluate_predictions(y_te, p_te)


def main() -> None:
    print("Loading chronological matches & player stats...")
    with get_connection() as conn:
        matches = load_chronological_matches(conn)
        pstats = load_player_match_stats_by_match(conn)
        cur = conn.cursor()
        cur.execute(
            """
            SELECT COUNT(*) AS cnt
            FROM ai_verified_facts
            WHERE point_in_time_verified = true
              AND point_in_time_at < '2024-04-25'
            """
        )
        pit_hist_facts = int(cur.fetchone()["cnt"])
        cur.execute("SELECT COUNT(*) AS cnt FROM ai_verified_facts")
        total_facts = int(cur.fetchone()["cnt"])

    print(f"Building leakage-free v18 dataset ({len(matches)} matches)...")
    df = build_leakage_free_dataset_v2(matches, pstats)
    # Normalize match_date to datetime.date
    df["mdate"] = pd.to_datetime(df["match_date"]).dt.date

    # 1. Baseline & Ablation on identical Task 10/11 split (cutoff 2024-04-25)
    cutoff = date(2024, 4, 25)
    tr_base = df[df["mdate"] < cutoff]
    te_base = df[df["mdate"] >= cutoff]

    feature_sets = {
        "Candidate_A_v18_full_47": list(FEATURE_COLUMNS_V2),
        "Candidate_B_ablate_no_player_squad_36": [c for c in FEATURE_COLUMNS_V2 if c not in PLAYER_SQUAD_FEATS],
        "Candidate_C_ablate_no_venue_home_42": [c for c in FEATURE_COLUMNS_V2 if c not in VENUE_HOME_FEATS],
        "Candidate_D_ablate_no_form_h2h_27": [c for c in FEATURE_COLUMNS_V2 if c not in FORM_H2H_FEATS],
        "Candidate_E_elo_format_only_7": ELO_FORMAT_FEATS,
    }

    ablation_results: Dict[str, Any] = {}
    for name, cols in feature_sets.items():
        print(f"Running {name} ({len(cols)} features)...")
        m = fit_eval_xgb(tr_base, te_base, cols)
        ablation_results[name] = {"featureCount": len(cols), "metrics": m}

    # 2. Rolling-Origin Chronological Validation (3 windows)
    windows = [
        ("window_2023", date(2023, 1, 1), date(2023, 12, 31)),
        ("window_2024", date(2024, 1, 1), date(2024, 12, 31)),
        ("window_2025_plus", date(2025, 1, 1), date(2030, 12, 31)),
    ]
    rolling_results: List[Dict[str, Any]] = []
    for wname, start_d, end_d in windows:
        tr_w = df[df["mdate"] < start_d]
        te_w = df[(df["mdate"] >= start_d) & (df["mdate"] <= end_d)]
        if len(te_w) < 50:
            continue
        print(f"Rolling window {wname}: train={len(tr_w)}, test={len(te_w)}...")
        m_full = fit_eval_xgb(tr_w, te_w, list(FEATURE_COLUMNS_V2))
        m_elo = fit_eval_xgb(tr_w, te_w, ELO_FORMAT_FEATS)
        rolling_results.append(
            {
                "window": wname,
                "trainSamples": int(len(tr_w)),
                "testSamples": int(len(te_w)),
                "testDateRange": [str(te_w["mdate"].min()), str(te_w["mdate"].max())],
                "v18_full_47": m_full,
                "elo_format_only_7": m_elo,
            }
        )

    # 3. Format breakdown on base test split
    by_format: Dict[str, Any] = {}
    for fmt in ["T20", "ODI", "Test"]:
        te_f = te_base[te_base["format"].str.upper() == fmt.upper()]
        if len(te_f) > 0:
            by_format[fmt] = {
                "samples": int(len(te_f)),
                "v18_full_47": fit_eval_xgb(tr_base, te_f, list(FEATURE_COLUMNS_V2)),
            }

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "baselineCutoff": str(cutoff),
        "trainSamples": int(len(tr_base)),
        "testSamples": int(len(te_base)),
        "geminiHistoricalCoverage": {
            "totalFactsInDb": total_facts,
            "pointInTimeVerifiedBeforeCutoff": pit_hist_facts,
            "status": (
                "INSUFFICIENT_HISTORICAL_COVERAGE"
                if pit_hist_facts < 100
                else "READY_FOR_CANDIDATE_TRAINING"
            ),
            "reason": (
                "Fewer than 100 point-in-time verified pre-2024-04-25 facts exist in ai_verified_facts; "
                "cannot honestly train/evaluate historical Gemini-derived features without fabrication."
            ),
        },
        "ablationExperiments": ablation_results,
        "rollingOriginValidation": rolling_results,
        "byFormatBaseTest": by_format,
        "championDecision": "RETAIN v18.0-elo-player-ml unchanged; no artifact overwritten.",
    }
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(f"SAVED {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
