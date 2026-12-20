"""Task 17 — Pre-Match Research Track: Independent Audit of Task 16 Real-Home Candidate + Ensemble + Confidence Analysis.

NEVER modifies or overwrites match_winner_model.pkl or live_t20_chase_model.pkl.
Saves all new candidates ONLY under data/models/candidates/.
"""

from __future__ import annotations

import hashlib
import json
import pickle
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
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

REPORTS_DIR = REPO_ROOT / "data" / "reports"
CAND_DIR = REPO_ROOT / "data" / "models" / "candidates"


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def paired_bootstrap(y: np.ndarray, pa: np.ndarray, pb: np.ndarray, n_boot: int = 500, seed: int = 42) -> Dict[str, Any]:
    rng = np.random.default_rng(seed)
    n = len(y)
    pa_c = np.clip(pa, 1e-6, 1.0 - 1e-6)
    pb_c = np.clip(pb, 1e-6, 1.0 - 1e-6)
    aa = ((pa_c >= 0.5).astype(int) == y).astype(float)
    ab = ((pb_c >= 0.5).astype(int) == y).astype(float)
    la = -(y * np.log(pa_c) + (1 - y) * np.log(1 - pa_c))
    lb = -(y * np.log(pb_c) + (1 - y) * np.log(1 - pb_c))
    ad, ld = [], []
    for _ in range(n_boot):
        idx = rng.integers(0, n, size=n)
        ad.append(float(np.mean(ab[idx] - aa[idx])))
        ld.append(float(np.mean(lb[idx] - la[idx])))
    return {
        "n": int(n),
        "iterations": n_boot,
        "accDiffMean": round(float(np.mean(ad)), 4),
        "accDiffCI95": [round(float(np.percentile(ad, 2.5)), 4), round(float(np.percentile(ad, 97.5)), 4)],
        "logLossDiffMean": round(float(np.mean(ld)), 4),
        "logLossDiffCI95": [round(float(np.percentile(ld, 2.5)), 4), round(float(np.percentile(ld, 97.5)), 4)],
        "pBBeatsAAcc": round(float(np.mean(np.array(ad) > 0)), 4),
        "pBBetterLL": round(float(np.mean(np.array(ld) < 0)), 4),
    }


def main() -> None:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    CAND_DIR.mkdir(parents=True, exist_ok=True)

    v18_path = REPO_ROOT / "data" / "models" / "match_winner_model.pkl"
    real_home_path = CAND_DIR / "cand_task16_xgb_real_home.pkl"

    with open(v18_path, "rb") as f:
        art_v18 = pickle.load(f)
    m_v18_obj = art_v18.get("xgboost") or art_v18.get("best_model") or art_v18.get("model")

    with open(real_home_path, "rb") as f:
        art_rh = pickle.load(f)
    m_rh_obj = art_rh["model"]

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

    p_v18 = m_v18_obj.predict_proba(X_te)[:, 1]
    p_rh = m_rh_obj.predict_proba(X_te)[:, 1]

    res_v18 = evaluate_predictions(y_te, p_v18)
    res_rh = evaluate_predictions(y_te, p_rh)
    boot_rh_vs_v18 = paired_bootstrap(y_te, p_v18, p_rh, n_boot=500)

    # Prediction agreement & geographic slice breakdown
    agree_pct = round(float(np.mean((p_v18 >= 0.5) == (p_rh >= 0.5)) * 100.0), 4)
    changed_cls = int(np.sum((p_v18 >= 0.5) != (p_rh >= 0.5)))

    has_home = ((te["t1_is_home"] == 1) | (te["t2_is_home"] == 1)).to_numpy()
    geo_slices = {
        "homeKnownMatches": {
            "count": int(np.sum(has_home)),
            "savedV18": evaluate_predictions(y_te[has_home], p_v18[has_home]),
            "realHomeCand": evaluate_predictions(y_te[has_home], p_rh[has_home]),
        },
        "homeUnknownOrNeutralMatches": {
            "count": int(np.sum(~has_home)),
            "savedV18": evaluate_predictions(y_te[~has_home], p_v18[~has_home]),
            "realHomeCand": evaluate_predictions(y_te[~has_home], p_rh[~has_home]),
        },
    }

    rh_audit = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "savedV18Sha256": sha256_file(v18_path),
        "realHomeCandidateSha256": sha256_file(real_home_path),
        "testSamples": int(len(te)),
        "savedV18Metrics": res_v18,
        "realHomeCandidateMetrics": res_rh,
        "pairedBootstrapRealHomeVsV18": boot_rh_vs_v18,
        "predictionAgreementPct": agree_pct,
        "changedClassifications": changed_cls,
        "geographicSlices": geo_slices,
        "promotionVerdict": (
            "STATISTICALLY_CREDIBLE_CANDIDATE"
            if (boot_rh_vs_v18["pBBeatsAAcc"] >= 0.95 and res_rh["logLoss"] <= res_v18["logLoss"])
            else "INCONCLUSIVE_RETAIN_V18"
        ),
    }
    with open(REPORTS_DIR / "task17_task16_real_home_candidate_audit.json", "w", encoding="utf-8") as f:
        json.dump(rh_audit, f, indent=2)

    # Train separate Task 17 Pre-Match Ensemble on enriched geography (XGB + LGBM + LR)
    lgbm_m = LGBMClassifier(
        n_estimators=250, max_depth=5, learning_rate=0.035, subsample=0.85,
        colsample_bytree=0.85, reg_lambda=5.0, random_state=42, verbose=-1, n_jobs=-1,
    ).fit(X_tr, y_tr)
    p_lgbm = lgbm_m.predict_proba(X_te)[:, 1]

    scaler = StandardScaler()
    lr_m = LogisticRegression(C=0.5, max_iter=1000, random_state=42).fit(scaler.fit_transform(X_tr), y_tr)
    p_lr = lr_m.predict_proba(scaler.transform(X_te))[:, 1]

    p_ens = 0.45 * p_rh + 0.40 * p_lgbm + 0.15 * p_lr
    res_ens = evaluate_predictions(y_te, p_ens)
    boot_ens_vs_v18 = paired_bootstrap(y_te, p_v18, p_ens, n_boot=500)

    ens_path = CAND_DIR / "cand_task17_prematch_ensemble_real_home.pkl"
    with open(ens_path, "wb") as f:
        pickle.dump({"weights": [0.45, 0.40, 0.15], "features": list(FEATURE_COLUMNS_V2), "lgbm": lgbm_m, "lr": lr_m, "scaler": scaler}, f)

    # Confidence-range accuracy analysis (transparent: report exact coverage!)
    conf_slices = []
    max_p = np.maximum(p_ens, 1.0 - p_ens)
    for thr in [0.50, 0.55, 0.60, 0.65, 0.70, 0.75, 0.80]:
        mask = max_p >= thr
        if np.any(mask):
            acc = float(np.mean((p_ens[mask] >= 0.5).astype(int) == y_te[mask]))
            conf_slices.append({
                "minConfidence": thr,
                "matches": int(np.sum(mask)),
                "coveragePct": round(float(np.mean(mask) * 100.0), 2),
                "accuracyPct": round(acc * 100.0, 2),
            })

    # Format breakdown for ensemble
    by_fmt = {}
    for fmt in ["T20", "ODI", "Test"]:
        mask = (te["format"].str.upper() == fmt.upper()).to_numpy()
        if np.any(mask):
            by_fmt[fmt] = {
                "samples": int(np.sum(mask)),
                "savedV18": evaluate_predictions(y_te[mask], p_v18[mask]),
                "ensemble": evaluate_predictions(y_te[mask], p_ens[mask]),
            }

    prematch_comp = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "cutoff": str(cutoff),
        "testSamples": int(len(te)),
        "target80PctReachedOverall": bool(res_ens["accuracy"] >= 0.80),
        "savedV18": res_v18,
        "task16RealHomeXgb": res_rh,
        "task17LgbmRealHome": evaluate_predictions(y_te, p_lgbm),
        "task17EnsembleRealHome": {
            "metrics": res_ens,
            "pairedBootstrapVsV18": boot_ens_vs_v18,
            "artifactSha256": sha256_file(ens_path),
        },
        "confidenceRangeSlices": conf_slices,
        "byFormat": by_fmt,
    }
    with open(REPORTS_DIR / "task17_prematch_candidate_comparison.json", "w", encoding="utf-8") as f:
        json.dump(prematch_comp, f, indent=2)

    print("TASK17_PREMATCH_DONE:", json.dumps({
        "savedV18": res_v18["accuracy"],
        "realHome": res_rh["accuracy"],
        "realHome_pBeats": boot_rh_vs_v18["pBBeatsAAcc"],
        "realHome_verdict": rh_audit["promotionVerdict"],
        "ensemble": res_ens,
        "ens_pBeats": boot_ens_vs_v18["pBBeatsAAcc"],
        "ens_pBetterLL": boot_ens_vs_v18["pBBetterLL"],
        "target80Overall": prematch_comp["target80PctReachedOverall"],
        "confSlices": conf_slices,
    }, indent=2))


if __name__ == "__main__":
    main()
