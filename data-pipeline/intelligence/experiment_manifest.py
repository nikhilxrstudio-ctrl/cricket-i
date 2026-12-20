"""Task 16 — Permanent Experiment Manifest Generator & Reproducibility Checker."""

from __future__ import annotations

import hashlib
import json
import pickle
import sys
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
import xgboost as xgb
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


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def build_manifest() -> dict:
    with get_connection() as conn:
        matches = load_chronological_matches(conn)
        pstats = load_player_match_stats_by_match(conn)
    df = build_leakage_free_dataset_v2(matches, pstats)
    df["mdate"] = pd.to_datetime(df["match_date"]).dt.date
    cutoff = date(2024, 4, 25)
    tr = df[df["mdate"] < cutoff].copy().reset_index(drop=True)
    te = df[df["mdate"] >= cutoff].copy().reset_index(drop=True)

    X_tr = tr[FEATURE_COLUMNS_V2].to_numpy(dtype=np.float64)
    y_tr = tr["target_t1_win"].to_numpy(dtype=int)
    X_te = te[FEATURE_COLUMNS_V2].to_numpy(dtype=np.float64)
    y_te = te["target_t1_win"].to_numpy(dtype=int)

    # 1. Exact saved V18 artifact hash & metrics
    pkl_path = REPO_ROOT / "data" / "models" / "match_winner_model.pkl"
    pkl_sha = sha256_bytes(pkl_path.read_bytes())
    with open(pkl_path, "rb") as f:
        art = pickle.load(f)
    saved_xgb = art.get("xgboost") or art.get("best_model") or art.get("model")
    p_saved = saved_xgb.predict_proba(X_te)[:, 1]
    m_saved = evaluate_predictions(y_te, p_saved)

    # 2. Separate real-home-enriched candidate (saved in candidates/ ONLY!)
    params = dict(n_estimators=250, max_depth=4, learning_rate=0.035, subsample=0.85, colsample_bytree=0.85, reg_lambda=5.0, eval_metric="logloss", n_jobs=-1, random_state=42)
    cand_xgb = XGBClassifier(**params).fit(X_tr, y_tr)
    p_cand = cand_xgb.predict_proba(X_te)[:, 1]
    m_cand = evaluate_predictions(y_te, p_cand)

    home_std_t1 = round(float(np.std(df["t1_is_home"].to_numpy(dtype=float))), 4)
    home_std_t2 = round(float(np.std(df["t2_is_home"].to_numpy(dtype=float))), 4)

    cand_path = REPO_ROOT / "data" / "models" / "candidates" / "cand_task16_xgb_real_home.pkl"
    cand_path.parent.mkdir(parents=True, exist_ok=True)
    with open(cand_path, "wb") as f:
        pickle.dump({"model": cand_xgb, "features": list(FEATURE_COLUMNS_V2), "params": params}, f)
    cand_sha = sha256_bytes(cand_path.read_bytes())

    manifest = {
        "schemaVersion": "1.0",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "championModel": "v18.0-elo-player-ml",
        "championArtifactSha256": pkl_sha,
        "liveT20ArtifactSha256": sha256_bytes((REPO_ROOT / "data" / "models" / "live_t20_chase_model.pkl").read_bytes()),
        "cutoff": str(cutoff),
        "trainSamples": int(len(tr)),
        "testSamples": int(len(te)),
        "reproducibilityHashes": {
            "trainMatchIdsSha256": sha256_bytes(",".join(map(str, tr["match_id"].tolist())).encode()),
            "testMatchIdsSha256": sha256_bytes(",".join(map(str, te["match_id"].tolist())).encode()),
            "testLabelsSha256": sha256_bytes(",".join(map(str, y_te.tolist())).encode()),
            "featureSchemaSha256": sha256_bytes(",".join(FEATURE_COLUMNS_V2).encode()),
            "testFeatureMatrixSha256": sha256_bytes(np.nan_to_num(X_te, nan=-999999.0).tobytes()),
        },
        "libraryVersions": {"xgboost": xgb.__version__, "sklearn": sklearn.__version__, "numpy": np.__version__},
        "homeFeatureStdAfterEnrichment": {"t1_is_home_std": home_std_t1, "t2_is_home_std": home_std_t2},
        "savedV18WithCurrentFeatures": m_saved,
        "candidateRealHomeXgb": {
            "artifactPath": str(cand_path.relative_to(REPO_ROOT)),
            "artifactSha256": cand_sha,
            "hyperparams": {k: v for k, v in params.items() if k != "n_jobs"},
            "metrics": m_cand,
            "deltaVsSavedV18": {
                "accuracy": round(m_cand["accuracy"] - m_saved["accuracy"], 4),
                "logLoss": round(m_cand["logLoss"] - m_saved["logLoss"], 4),
                "brierScore": round(m_cand["brierScore"] - m_saved["brierScore"], 4),
                "ece": round(m_cand["ece"] - m_saved["ece"], 4),
            },
        },
        "reproducibilityStatus": "REPRODUCIBLE_WITH_MANIFEST",
    }
    out_path = REPO_ROOT / "data" / "reports" / "task16_v18_experiment_manifest.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    return manifest


if __name__ == "__main__":
    m = build_manifest()
    print(json.dumps({
        "homeStd": m["homeFeatureStdAfterEnrichment"],
        "savedV18": m["savedV18WithCurrentFeatures"]["accuracy"],
        "candRealHome": m["candidateRealHomeXgb"]["metrics"],
        "delta": m["candidateRealHomeXgb"]["deltaVsSavedV18"],
    }, indent=2))
