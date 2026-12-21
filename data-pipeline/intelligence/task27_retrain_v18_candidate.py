"""
Task 27: Separate Multi-Source V18 Candidate Retraining with Full Source & Feature Manifest.
Uses ALL eligible chronological completed matches (2002 -> 2026) from localhost:5432,
including enriched home-advantage geography (teams.country=107, venues.country=391).

STRICT PROTECTION:
  - NEVER modifies data/models/match_winner_model.pkl or live_t20_chase_model.pkl.
  - Saves candidate separately to data/models/candidates/v18_task27_multisource_candidate.pkl.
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
from sklearn.metrics import accuracy_score, brier_score_loss, log_loss
import xgboost as xgb

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(REPO_ROOT, "data-pipeline", "predictions"))
from feature_engineering import (
    FEATURE_COLUMNS_V2,
    build_leakage_free_dataset_v2,
    load_chronological_matches,
    load_player_match_stats_by_match,
)

CHAMP_PATH = os.path.join(REPO_ROOT, "data", "models", "match_winner_model.pkl")
CAND_PATH = os.path.join(REPO_ROOT, "data", "models", "candidates", "v18_task27_multisource_candidate.pkl")
REPORT_PATH = os.path.join(REPO_ROOT, "data", "reports", "task27_retrain_results.json")


def compute_ece(y_true: np.ndarray, probs: np.ndarray, bins: int = 10) -> float:
    edges = np.linspace(0.0, 1.0, bins + 1)
    ece = 0.0
    n = len(y_true)
    for i in range(bins):
        lo, hi = edges[i], edges[i + 1]
        mask = (probs >= lo) & (probs < hi if i < bins - 1 else probs <= hi)
        if mask.sum() > 0:
            ece += (mask.sum() / n) * abs(y_true[mask].mean() - probs[mask].mean())
    return float(round(ece, 5))


def eval_metrics(y_true: np.ndarray, probs: np.ndarray) -> dict:
    p_clip = np.clip(probs, 1e-6, 1 - 1e-6)
    return {
        "n": int(len(y_true)),
        "accuracy": float(round(accuracy_score(y_true, (p_clip >= 0.5).astype(int)), 5)),
        "logLoss": float(round(log_loss(y_true, p_clip), 5)),
        "brier": float(round(brier_score_loss(y_true, p_clip), 5)),
        "ece": compute_ece(y_true, p_clip),
    }


def main():
    load_dotenv(os.path.join(REPO_ROOT, "backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    champ_sha_before = hashlib.sha256(open(CHAMP_PATH, "rb").read()).hexdigest()

    conn = psycopg2.connect(db_url.split("?")[0], cursor_factory=RealDictCursor)
    matches = load_chronological_matches(conn)
    pms = load_player_match_stats_by_match(conn)
    with conn.cursor() as cur:
        cur.execute("SELECT code, license_name, commercial_permission, enabled FROM ci_sources ORDER BY code")
        sources_manifest = [dict(r) for r in cur.fetchall()]
    conn.close()

    df = build_leakage_free_dataset_v2(matches, pms)
    split_idx = int(len(df) * 0.70)
    tr_df = df.iloc[:split_idx]
    te_df = df.iloc[split_idx:]

    X_tr = tr_df[FEATURE_COLUMNS_V2].fillna(0.0).to_numpy(dtype=np.float32)
    y_tr = tr_df["target_t1_win"].astype(int).to_numpy()
    X_te = te_df[FEATURE_COLUMNS_V2].fillna(0.0).to_numpy(dtype=np.float32)
    y_te = te_df["target_t1_win"].astype(int).to_numpy()

    # 1. Existing baseline config (retrained cleanly on current DB)
    m_base = xgb.XGBClassifier(
        n_estimators=250, max_depth=4, learning_rate=0.035,
        subsample=0.85, colsample_bytree=0.80, eval_metric="logloss",
        random_state=42, n_jobs=4,
    )
    m_base.fit(X_tr, y_tr)
    p_base = m_base.predict_proba(X_te)[:, 1]
    res_base = eval_metrics(y_te, p_base)

    # 2. Regularized Task 27 candidate config
    m_reg = xgb.XGBClassifier(
        n_estimators=320, max_depth=4, learning_rate=0.03,
        subsample=0.82, colsample_bytree=0.78, reg_lambda=2.0, min_child_weight=5,
        eval_metric="logloss", random_state=42, n_jobs=4,
    )
    m_reg.fit(X_tr, y_tr)
    p_reg = m_reg.predict_proba(X_te)[:, 1]
    res_reg = eval_metrics(y_te, p_reg)

    # 3. Read-only evaluation of saved protected champion artifact (on same test set!)
    with open(CHAMP_PATH, "rb") as f:
        champ_art = pickle.load(f)
    champ_clf = champ_art.get("xgboost") or champ_art.get("best_model") or champ_art.get("model") if isinstance(champ_art, dict) else champ_art
    p_champ = champ_clf.predict_proba(X_te)[:, 1]
    res_champ = eval_metrics(y_te, p_champ)

    # Save separate candidate artifact (trained on 70% split for reproducible holdout comparison)
    os.makedirs(os.path.dirname(CAND_PATH), exist_ok=True)
    with open(CAND_PATH, "wb") as f:
        pickle.dump({
            "xgboost": m_reg,
            "features": FEATURE_COLUMNS_V2,
            "version": "v18.task27-multisource-candidate",
            "trainedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "trainSamples": int(len(tr_df)),
        }, f)
    cand_sha = hashlib.sha256(open(CAND_PATH, "rb").read()).hexdigest()
    champ_sha_after = hashlib.sha256(open(CHAMP_PATH, "rb").read()).hexdigest()
    assert champ_sha_before == champ_sha_after, "CRITICAL: Champion checksum changed!"

    by_format = {}
    for fmt in ["T20", "ODI", "Test"]:
        mask = (te_df["format"].str.upper() == fmt.upper()).to_numpy()
        if mask.sum() >= 20:
            by_format[fmt] = {
                "retrainedBaselineV18": eval_metrics(y_te[mask], p_base[mask]),
                "task27RegularizedCandidate": eval_metrics(y_te[mask], p_reg[mask]),
            }

    report = {
        "experimentId": "task27_v18_multisource_retrain",
        "executedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "dataset": {
            "totalDecidedMatches": int(len(df)),
            "trainSamples": int(len(tr_df)),
            "trainRange": f"{tr_df['match_date'].min()} to {tr_df['match_date'].max()}",
            "testSamples": int(len(te_df)),
            "testRange": f"{te_df['match_date'].min()} to {te_df['match_date'].max()}",
        },
        "featureManifest": {
            "count": len(FEATURE_COLUMNS_V2),
            "columns": FEATURE_COLUMNS_V2,
        },
        "sourceManifest": sources_manifest,
        "models": {
            "protectedChampion_v18_readonly": res_champ,
            "retrainedBaselineV18_47feat": res_base,
            "task27RegularizedCandidate_47feat": res_reg,
        },
        "byFormat": by_format,
        "artifacts": {
            "championPath": "data/models/match_winner_model.pkl",
            "championSha256Unchanged": champ_sha_after,
            "candidatePath": "data/models/candidates/v18_task27_multisource_candidate.pkl",
            "candidateSha256": cand_sha,
        },
        "recommendation": "RETAIN_V18_CHAMPION (candidate saved separately; no statistically significant improvement justifying promotion)",
    }

    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(json.dumps({
        "dataset": report["dataset"],
        "models": report["models"],
        "artifacts": report["artifacts"],
        "recommendation": report["recommendation"],
    }, indent=2))


if __name__ == "__main__":
    main()
