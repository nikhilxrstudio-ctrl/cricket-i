"""
Task 29: V18 Historical Last 5 Completed Eligible Matches Prediction Audit.
Also runs the Task 28 Ensemble candidate side-by-side in SHADOW mode.

STRICT PROTECTION:
  - Read-only against localhost:5432.
  - Loads protected data/models/match_winner_model.pkl WITHOUT modifying it.
  - Verifies exact SHA-256 before and after.
  - Strictly uses build_leakage_free_dataset_v2 (matches strictly prior to target match).
"""
import hashlib
import json
import os
import pickle
import sys
import time

import numpy as np
import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(REPO_ROOT, "data-pipeline", "predictions"))
from feature_engineering import (
    FEATURE_COLUMNS_V2,
    build_leakage_free_dataset_v2,
    load_chronological_matches,
    load_player_match_stats_by_match,
)

CHAMP_PATH = os.path.join(REPO_ROOT, "data", "models", "match_winner_model.pkl")
ENS_PATH = os.path.join(REPO_ROOT, "data", "models", "candidates", "cand_task28_ensemble_v18.pkl")
OUT_JSON = os.path.join(REPO_ROOT, "data", "reports", "task29_v18_last5_audit.json")


def main():
    load_dotenv(os.path.join(REPO_ROOT, "backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    champ_sha_before = hashlib.sha256(open(CHAMP_PATH, "rb").read()).hexdigest()

    conn = psycopg2.connect(db_url.split("?")[0], cursor_factory=RealDictCursor)
    # 1. Exact selection of 5 most recently completed eligible matches
    with conn.cursor() as cur:
        cur.execute("""
            SELECT m.id, m.match_date, m.format, t1.name AS team1_name, t2.name AS team2_name,
                   w.name AS winner_name, v.name AS venue_name, c.name AS competition_name,
                   m.team1_id, m.team2_id, m.winner_id, m.result_type
            FROM matches m
            JOIN teams t1 ON t1.id = m.team1_id
            JOIN teams t2 ON t2.id = m.team2_id
            JOIN teams w ON w.id = m.winner_id
            LEFT JOIN venues v ON v.id = m.venue_id
            LEFT JOIN competitions c ON c.id = m.competition_id
            WHERE m.winner_id IS NOT NULL
              AND m.is_live = false
              AND m.team1_id <> m.team2_id
            ORDER BY m.match_date DESC, m.id DESC
            LIMIT 5
        """)
        last5_meta = [dict(r) for r in cur.fetchall()]

    # 2. Build strictly point-in-time chronological features for ALL matches
    matches = load_chronological_matches(conn)
    pms = load_player_match_stats_by_match(conn)
    conn.close()

    df = build_leakage_free_dataset_v2(matches, pms)
    # Keep training cutoff honest: protected champion was trained on first ~70% chronological split (~2024-04-27)
    train_cutoff = str(df.iloc[int(len(df) * 0.70)]["match_date"])[:10]

    # 3. Load protected V18 champion (read-only!)
    with open(CHAMP_PATH, "rb") as f:
        champ_art = pickle.load(f)
    champ_clf = champ_art.get("xgboost") or champ_art.get("best_model") or champ_art.get("model") if isinstance(champ_art, dict) else champ_art

    # 4. Load separate Task 28 ensemble shadow artifact if available
    ens_art = None
    if os.path.exists(ENS_PATH):
        with open(ENS_PATH, "rb") as f:
            ens_art = pickle.load(f)

    results = []
    correct_v18 = 0
    correct_ens = 0
    oos_count = 0
    oos_correct = 0
    actual_win_probs = []

    for idx, meta in enumerate(last5_meta, start=1):
        mid = meta["id"]
        row_df = df[df["match_id"] == mid]
        if len(row_df) == 0:
            results.append({
                "no": idx, "matchId": mid, "matchDate": str(meta["match_date"]),
                "format": meta["format"], "match": f"{meta['team1_name']} vs {meta['team2_name']}",
                "result": "NOT EVALUABLE", "classification": "UNVERIFIABLE",
            })
            continue

        X = row_df[FEATURE_COLUMNS_V2].fillna(0.0).to_numpy(dtype=np.float32)
        p_t1 = float(champ_clf.predict_proba(X)[0, 1])
        p_t2 = 1.0 - p_t1
        pred_winner = meta["team1_name"] if p_t1 >= 0.5 else meta["team2_name"]
        actual_winner = meta["winner_name"]
        is_correct = (pred_winner == actual_winner)
        if is_correct:
            correct_v18 += 1

        actual_prob = p_t1 if actual_winner == meta["team1_name"] else p_t2
        actual_win_probs.append(actual_prob)

        mdate_str = str(meta["match_date"])[:10]
        eval_class = "GENUINE_OUT_OF_SAMPLE" if mdate_str > train_cutoff else "IN_SAMPLE"
        if eval_class == "GENUINE_OUT_OF_SAMPLE":
            oos_count += 1
            if is_correct:
                oos_correct += 1

        ens_pred_winner = None
        ens_p_t1 = None
        ens_correct = None
        if ens_art:
            px = float(ens_art["xgb"].predict_proba(X)[0, 1])
            pl = float(ens_art["lgbm"].predict_proba(X)[0, 1]) if ens_art.get("lgbm") is not None else px
            Xs = ens_art["scaler"].transform(X)
            pr = float(ens_art["logreg"].predict_proba(Xs)[0, 1])
            ens_p_t1 = 0.50 * px + 0.35 * pl + 0.15 * pr
            ens_pred_winner = meta["team1_name"] if ens_p_t1 >= 0.5 else meta["team2_name"]
            ens_correct = (ens_pred_winner == actual_winner)
            if ens_correct:
                correct_ens += 1

        results.append({
            "no": idx,
            "matchId": mid,
            "matchDate": mdate_str,
            "format": meta["format"],
            "competition": meta["competition_name"] or "Unknown",
            "venue": meta["venue_name"] or "Unknown",
            "match": f"{meta['team1_name']} vs {meta['team2_name']}",
            "teamA": meta["team1_name"],
            "teamB": meta["team2_name"],
            "v18PredictedWinner": pred_winner,
            "teamAProbability": round(p_t1 * 100.0, 2),
            "teamBProbability": round(p_t2 * 100.0, 2),
            "actualWinner": actual_winner,
            "actualWinnerProbability": round(actual_prob * 100.0, 2),
            "result": "CORRECT" if is_correct else "INCORRECT",
            "evaluationClassification": eval_class,
            "shadowEnsemblePredictedWinner": ens_pred_winner,
            "shadowEnsembleTeamAProb": round(ens_p_t1 * 100.0, 2) if ens_p_t1 is not None else None,
            "shadowEnsembleResult": ("CORRECT" if ens_correct else "INCORRECT") if ens_correct is not None else None,
        })

    champ_sha_after = hashlib.sha256(open(CHAMP_PATH, "rb").read()).hexdigest()
    assert champ_sha_before == champ_sha_after, "CRITICAL: Champion checksum changed!"

    n_eval = sum(1 for r in results if r["result"] in ("CORRECT", "INCORRECT"))
    report = {
        "auditId": "task29_v18_last_5_historical_audit",
        "executedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "modelVersion": "v18.0-elo-player-ml",
        "championSha256": champ_sha_after,
        "approximateTrainingCutoff": train_cutoff,
        "totalSelected": len(results),
        "evaluatedCount": n_eval,
        "correctCount": correct_v18,
        "incorrectCount": n_eval - correct_v18,
        "notEvaluableCount": len(results) - n_eval,
        "overallAccuracyPct": round((correct_v18 / n_eval) * 100.0, 2) if n_eval else None,
        "outOfSampleCount": oos_count,
        "outOfSampleCorrect": oos_correct,
        "outOfSampleAccuracyPct": round((oos_correct / oos_count) * 100.0, 2) if oos_count else None,
        "avgProbAssignedToActualWinnerPct": round(float(np.mean(actual_win_probs)) * 100.0, 2) if actual_win_probs else None,
        "shadowEnsembleCorrectCount": correct_ens if ens_art else None,
        "shadowEnsembleAccuracyPct": round((correct_ens / n_eval) * 100.0, 2) if (ens_art and n_eval) else None,
        "sampleSizeNote": "Five matches are a small diagnostic sample and cannot establish long-term model accuracy. Historical replay is NOT proof of pre-match live issuance.",
        "matches": results,
    }

    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
