"""
Task 28: Model-Family Diversity Experiment on Exact V18 47 Features (4 Non-Overlapping Windows).
Compares:
  1. Baseline V18 XGBoost (47 feat)
  2. LightGBM (47 feat)
  3. Calibrated LogisticRegression (47 feat, StandardScaler fit on train ONLY)
  4. Weighted Ensemble (0.50 XGB + 0.35 LGBM + 0.15 LogReg)

Saves separate candidate artifact to data/models/candidates/cand_task28_ensemble_v18.pkl.
NEVER touches protected data/models/match_winner_model.pkl!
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
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, log_loss
from sklearn.preprocessing import StandardScaler
import xgboost as xgb

try:
    import lightgbm as lgb
    HAS_LGBM = True
except Exception:
    HAS_LGBM = False

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(REPO_ROOT, "data-pipeline", "predictions"))
from feature_engineering import (
    FEATURE_COLUMNS_V2,
    build_leakage_free_dataset_v2,
    load_chronological_matches,
    load_player_match_stats_by_match,
)

CAND_PATH = os.path.join(REPO_ROOT, "data", "models", "candidates", "cand_task28_ensemble_v18.pkl")
REPORT_PATH = os.path.join(REPO_ROOT, "data", "reports", "task28_ensemble_experiment.json")

WINDOWS = [
    ("W1_2022", "2022-01-01", "2022-12-31"),
    ("W2_2023", "2023-01-01", "2023-12-31"),
    ("W3_2024", "2024-01-01", "2024-12-31"),
    ("W4_2025_2026", "2025-01-01", "2026-12-31"),
]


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


def paired_bootstrap(y_true: np.ndarray, p_base: np.ndarray, p_cand: np.ndarray, n_boot: int = 1000, seed: int = 42) -> dict:
    rng = np.random.default_rng(seed)
    n = len(y_true)
    acc_diff = ((p_cand >= 0.5).astype(int) == y_true).astype(float) - ((p_base >= 0.5).astype(int) == y_true).astype(float)
    ll_diff = (
        -(y_true * np.log(np.clip(p_cand, 1e-6, 1 - 1e-6)) + (1 - y_true) * np.log(np.clip(1 - p_cand, 1e-6, 1 - 1e-6)))
        + (y_true * np.log(np.clip(p_base, 1e-6, 1 - 1e-6)) + (1 - y_true) * np.log(np.clip(1 - p_base, 1e-6, 1 - 1e-6)))
    )
    idx = rng.integers(0, n, size=(n_boot, n))
    a_b = acc_diff[idx].mean(axis=1)
    l_b = ll_diff[idx].mean(axis=1)
    p_val = float(min(1.0, 2.0 * min((a_b <= 0).mean(), (a_b >= 0).mean())))
    return {
        "accDelta": float(round(acc_diff.mean(), 5)),
        "accDelta95CI": [float(round(np.percentile(a_b, 2.5), 5)), float(round(np.percentile(a_b, 97.5), 5))],
        "accPValue": float(round(p_val, 4)),
        "logLossDelta": float(round(ll_diff.mean(), 5)),
        "logLossDelta95CI": [float(round(np.percentile(l_b, 2.5), 5)), float(round(np.percentile(l_b, 97.5), 5))],
    }


def main():
    load_dotenv(os.path.join(REPO_ROOT, "backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    print(f"=== Task 28 Model-Family Diversity Experiment (HAS_LGBM={HAS_LGBM}) ===")
    conn = psycopg2.connect(db_url.split("?")[0], cursor_factory=RealDictCursor)
    matches = load_chronological_matches(conn)
    pms = load_player_match_stats_by_match(conn)
    conn.close()

    df = build_leakage_free_dataset_v2(matches, pms)
    df["match_date_str"] = df["match_date"].astype(str).str.slice(0, 10)

    pooled_y, pooled_fmt = [], []
    pooled_p = {"xgb": [], "lgbm": [], "logreg": [], "ensemble": []}
    window_results = []
    last_artifacts = {}

    for wname, start_dt, end_dt in WINDOWS:
        tr = df[df["match_date_str"] < start_dt]
        te = df[(df["match_date_str"] >= start_dt) & (df["match_date_str"] <= end_dt)]
        X_tr = tr[FEATURE_COLUMNS_V2].fillna(0.0).to_numpy(dtype=np.float32)
        y_tr = tr["target_t1_win"].astype(int).to_numpy()
        X_te = te[FEATURE_COLUMNS_V2].fillna(0.0).to_numpy(dtype=np.float32)
        y_te = te["target_t1_win"].astype(int).to_numpy()

        # 1. XGBoost
        m_xgb = xgb.XGBClassifier(
            n_estimators=250, max_depth=4, learning_rate=0.035,
            subsample=0.85, colsample_bytree=0.80, eval_metric="logloss",
            random_state=42, n_jobs=4,
        )
        m_xgb.fit(X_tr, y_tr)
        p_xgb = m_xgb.predict_proba(X_te)[:, 1]

        # 2. Logistic Regression (scaler fit strictly on train!)
        scaler = StandardScaler()
        X_tr_s = scaler.fit_transform(X_tr)
        X_te_s = scaler.transform(X_te)
        m_lr = LogisticRegression(C=0.2, max_iter=500, random_state=42)
        m_lr.fit(X_tr_s, y_tr)
        p_lr = m_lr.predict_proba(X_te_s)[:, 1]

        # 3. LightGBM if available
        if HAS_LGBM:
            m_lgb = lgb.LGBMClassifier(
                n_estimators=260, learning_rate=0.03, num_leaves=15,
                subsample=0.85, colsample_bytree=0.80, random_state=42, verbose=-1, n_jobs=4,
            )
            m_lgb.fit(X_tr, y_tr)
            p_lgb = m_lgb.predict_proba(X_te)[:, 1]
            p_ens = 0.50 * p_xgb + 0.35 * p_lgb + 0.15 * p_lr
        else:
            m_lgb = None
            p_lgb = p_xgb
            p_ens = 0.70 * p_xgb + 0.30 * p_lr

        pooled_y.append(y_te)
        pooled_fmt.append(te["format"].str.upper().to_numpy())
        pooled_p["xgb"].append(p_xgb)
        pooled_p["lgbm"].append(p_lgb)
        pooled_p["logreg"].append(p_lr)
        pooled_p["ensemble"].append(p_ens)

        if wname == WINDOWS[-1][0]:
            last_artifacts = {"xgb": m_xgb, "lgbm": m_lgb, "scaler": scaler, "logreg": m_lr, "features": FEATURE_COLUMNS_V2}

        wm = {k: eval_metrics(y_te, v) for k, v in [("xgb", p_xgb), ("lgbm", p_lgb), ("logreg", p_lr), ("ensemble", p_ens)]}
        window_results.append({
            "window": wname, "trainSamples": int(len(tr)), "testSamples": int(len(te)),
            "testRange": f"{start_dt} to {end_dt}", "models": wm,
        })
        print(f"  {wname}: XGB={wm['xgb']['accuracy']*100:.2f}% | LGBM={wm['lgbm']['accuracy']*100:.2f}% | LR={wm['logreg']['accuracy']*100:.2f}% | ENS={wm['ensemble']['accuracy']*100:.2f}% (LL {wm['ensemble']['logLoss']})")

    y_all = np.concatenate(pooled_y)
    fmt_all = np.concatenate(pooled_fmt)
    p_all = {k: np.concatenate(v) for k, v in pooled_p.items()}

    pooled_metrics = {k: eval_metrics(y_all, p_all[k]) for k in p_all}
    ens_boot = paired_bootstrap(y_all, p_all["xgb"], p_all["ensemble"])

    by_format = {}
    for fmt in ["T20", "ODI", "Test"]:
        mask = fmt_all == fmt.upper()
        if mask.sum() >= 50:
            by_format[fmt] = {k: eval_metrics(y_all[mask], p_all[k][mask]) for k in p_all}

    os.makedirs(os.path.dirname(CAND_PATH), exist_ok=True)
    with open(CAND_PATH, "wb") as f:
        pickle.dump(last_artifacts, f)
    cand_sha = hashlib.sha256(open(CAND_PATH, "rb").read()).hexdigest()

    sig = bool(ens_boot["accDelta"] > 0 and ens_boot["accPValue"] < 0.05)
    report = {
        "experimentId": "task28_model_family_ensemble",
        "executedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "hasLightGBM": HAS_LGBM,
        "weights": "0.50 XGB + 0.35 LGBM + 0.15 LogReg" if HAS_LGBM else "0.70 XGB + 0.30 LogReg",
        "windows": window_results,
        "pooledMetrics": pooled_metrics,
        "ensembleVsXgb": ens_boot,
        "byFormat": by_format,
        "candidateArtifact": {"path": "data/models/candidates/cand_task28_ensemble_v18.pkl", "sha256": cand_sha},
        "recommendation": "ENSEMBLE_CANDIDATE_WORTH_REVIEW" if sig else "RETAIN_V18_CHAMPION (ensemble gain not statistically significant; better log-loss noted if negative)",
    }
    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"\n=== POOLED RESULTS (n={len(y_all)}) ===")
    for k, m in pooled_metrics.items():
        print(f"  {k}: Acc={m['accuracy']*100:.2f}% LL={m['logLoss']} Brier={m['brier']} ECE={m['ece']}")
    print("Ensemble vs XGB:", ens_boot)
    print("RECOMMENDATION:", report["recommendation"])


if __name__ == "__main__":
    main()
