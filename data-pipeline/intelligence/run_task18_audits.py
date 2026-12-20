"""Task 18 — Standalone Diagnostic Script (NOT a test file).

Computes verified numbers for:
1. Task 17 artifact SHA-256 & metric reconciliation
2. Pre-match binary confidence symmetry check: confidence = max(pA, pB) for BOTH teams
3. State-level vs Match-level evaluation for Live T20 (4,537 matches) & Live ODI (1,146 matches)
4. Match-clustered bootstrap 95% CIs
5. Real-world Live Feed DB quality audit (live_fixture_states, snapshots, sync logs)

Strictly read-only against DB and champion artifacts.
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

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection
from intelligence.run_task17_live_research import BASE_FEATS, V2_FEATS, load_chase_states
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


def match_level_stats_and_bootstrap(df_te: pd.DataFrame, probs: np.ndarray, n_boot: int = 500, seed: int = 42) -> Dict[str, Any]:
    y = df_te["chase_won"].to_numpy(dtype=int)
    preds = (probs >= 0.5).astype(int)
    correct = (preds == y).astype(float)
    mids = df_te["match_id"].to_numpy()
    p_clip = np.clip(probs, 1e-6, 1.0 - 1e-6)
    ll_arr = -(y * np.log(p_clip) + (1 - y) * np.log(1 - p_clip))
    br_arr = (p_clip - y) ** 2

    # Group by unique match
    tmp = pd.DataFrame({"match_id": mids, "correct": correct, "ll": ll_arr, "br": br_arr})
    grp = tmp.groupby("match_id").agg(states=("correct", "count"), acc=("correct", "mean"), ll=("ll", "mean"), br=("br", "mean"))

    # Match-clustered bootstrap (resampling ENTIRE matches together)
    unique_mids = grp.index.to_numpy()
    mid_to_idx: Dict[int, np.ndarray] = {}
    for i, mid in enumerate(mids):
        mid_to_idx.setdefault(int(mid), []).append(i)
    mid_arr = {m: np.array(v, dtype=np.int32) for m, v in mid_to_idx.items()}

    rng = np.random.default_rng(seed)
    b_acc, b_ll, b_br = [], [], []
    for _ in range(n_boot):
        samp = rng.choice(unique_mids, size=len(unique_mids), replace=True)
        idxs = np.concatenate([mid_arr[int(m)] for m in samp])
        b_acc.append(float(np.mean(correct[idxs])))
        b_ll.append(float(np.mean(ll_arr[idxs])))
        b_br.append(float(np.mean(br_arr[idxs])))

    def ci95(arr: List[float]) -> List[float]:
        return [round(float(np.percentile(arr, 2.5)), 4), round(float(np.percentile(arr, 97.5)), 4)]

    return {
        "uniqueMatches": int(len(grp)),
        "totalStates": int(len(y)),
        "stateLevelAccuracy": round(float(np.mean(correct)), 4),
        "matchLevelMeanAccuracy": round(float(grp["acc"].mean()), 4),
        "matchLevelMedianAccuracy": round(float(grp["acc"].median()), 4),
        "matchesAbove80Pct": int((grp["acc"] >= 0.80).sum()),
        "matchesBelow80Pct": int((grp["acc"] < 0.80).sum()),
        "pctMatchesAbove80": round(float((grp["acc"] >= 0.80).mean() * 100.0), 2),
        "clusteredBootstrap": {
            "iterations": n_boot,
            "accuracyCI95": ci95(b_acc),
            "logLossCI95": ci95(b_ll),
            "brierCI95": ci95(b_br),
        },
    }


def main() -> None:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    cutoff = date(2024, 4, 25)

    # 1. Artifact checksum reconciliation
    artifacts = {
        "v18_champion": REPO_ROOT / "data" / "models" / "match_winner_model.pkl",
        "live_t20_champion": REPO_ROOT / "data" / "models" / "live_t20_chase_model.pkl",
        "cand_task16_xgb_real_home": CAND_DIR / "cand_task16_xgb_real_home.pkl",
        "cand_task17_prematch_ensemble_real_home": CAND_DIR / "cand_task17_prematch_ensemble_real_home.pkl",
        "cand_task17_live_t20_v2_ensemble": CAND_DIR / "cand_task17_live_t20_v2_ensemble.pkl",
        "cand_task17_live_odi_chase_v1": CAND_DIR / "cand_task17_live_odi_chase_v1.pkl",
    }
    art_hashes = {
        name: {"path": str(p.relative_to(REPO_ROOT)), "exists": p.exists(), "sha256": sha256_file(p) if p.exists() else None}
        for name, p in artifacts.items()
    }

    # 2. Pre-match confidence symmetry audit (BOTH Team A and Team B picks!)
    with get_connection() as conn:
        matches = load_chronological_matches(conn)
        pstats = load_player_match_stats_by_match(conn)
        cur = conn.cursor()
        feed_audit: Dict[str, Any] = {}
        for tbl in ("live_fixture_states", "live_match_snapshots", "live_match_sync_logs"):
            cur.execute(f"SELECT COUNT(*) AS cnt FROM {tbl}")
            feed_audit[tbl] = int(cur.fetchone()["cnt"])
        cur.execute("SELECT COUNT(*) AS cnt FROM matches WHERE is_live = true")
        feed_audit["matchesCurrentlyLive"] = int(cur.fetchone()["cnt"])
        cur.execute("SELECT COUNT(*) AS cnt FROM matches WHERE lifecycle_status = 'SCHEDULED'")
        feed_audit["matchesScheduled"] = int(cur.fetchone()["cnt"])
        cur.execute("SELECT COUNT(*) AS cnt FROM matches WHERE lifecycle_status IN ('COMPLETED_PENDING_DETAILS', 'FINAL_SCORECARD_PENDING')")
        feed_audit["matchesPendingFinalization"] = int(cur.fetchone()["cnt"])

    df_pm = build_leakage_free_dataset_v2(matches, pstats)
    df_pm["mdate"] = pd.to_datetime(df_pm["match_date"]).dt.date
    te_pm = df_pm[df_pm["mdate"] >= cutoff].copy()
    X_te = te_pm[FEATURE_COLUMNS_V2].to_numpy(dtype=np.float64)
    y_te = te_pm["target_t1_win"].to_numpy(dtype=int)

    with open(artifacts["cand_task16_xgb_real_home"], "rb") as f:
        rh_m = pickle.load(f)["model"]
    with open(artifacts["cand_task17_prematch_ensemble_real_home"], "rb") as f:
        ens_art = pickle.load(f)
    p_rh = rh_m.predict_proba(X_te)[:, 1]
    p_lgbm = ens_art["lgbm"].predict_proba(X_te)[:, 1]
    p_lr = ens_art["lr"].predict_proba(ens_art["scaler"].transform(X_te))[:, 1]
    p_ens = 0.45 * p_rh + 0.40 * p_lgbm + 0.15 * p_lr

    # Verify symmetry: confidence = max(pA, pB) includes BOTH team A & team B confident picks!
    conf = np.maximum(p_ens, 1.0 - p_ens)
    pred = (p_ens >= 0.5).astype(int)
    conf_audit = []
    for thr in [0.50, 0.55, 0.60, 0.65, 0.70, 0.75, 0.80]:
        mask = conf >= thr
        t1_picks = int(np.sum(mask & (pred == 1)))
        t2_picks = int(np.sum(mask & (pred == 0)))
        n_m = int(np.sum(mask))
        n_ok = int(np.sum(pred[mask] == y_te[mask]))
        conf_audit.append({
            "threshold": thr,
            "matches": n_m,
            "excluded": int(len(y_te) - n_m),
            "coveragePct": round((n_m / len(y_te)) * 100.0, 2),
            "correct": n_ok,
            "incorrect": n_m - n_ok,
            "teamAPicks": t1_picks,
            "teamBPicks": t2_picks,
            "accuracyPct": round((n_ok / max(1, n_m)) * 100.0, 2),
        })

    # 3. Live T20 & Live ODI State-level vs Match-level evaluation
    t20_df = load_chase_states("T20", 120, [36, 48, 60, 72, 81, 90, 102, 108, 114], 80, 280)
    te_t20 = t20_df[t20_df["match_date"] >= cutoff].copy()
    with open(artifacts["live_t20_champion"], "rb") as f:
        t20_champ = pickle.load(f)["model"]
    p_t20 = t20_champ.predict_proba(te_t20[BASE_FEATS].to_numpy(dtype=float))[:, 1]
    t20_mvs = match_level_stats_and_bootstrap(te_t20, p_t20, n_boot=500)

    odi_df = load_chase_states("ODI", 300, [60, 90, 120, 150, 180, 210, 240, 270, 288], 120, 450)
    te_odi = odi_df[odi_df["match_date"] >= cutoff].copy()
    with open(artifacts["cand_task17_live_odi_chase_v1"], "rb") as f:
        odi_cand = pickle.load(f)["model"]
    p_odi = odi_cand.predict_proba(te_odi[V2_FEATS].to_numpy(dtype=float))[:, 1]
    odi_mvs = match_level_stats_and_bootstrap(te_odi, p_odi, n_boot=500)

    out = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "artifactChecksums": art_hashes,
        "prematchConfidenceSymmetryAudit": conf_audit,
        "liveT20MatchVsState": t20_mvs,
        "liveOdiMatchVsState": odi_mvs,
        "liveFeedDbAudit": feed_audit,
    }
    with open(REPORTS_DIR / "task18_task17_reconciliation.json", "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)

    print("TASK18_AUDIT_DONE:", json.dumps({
        "conf_070": [x for x in conf_audit if x["threshold"] == 0.70][0],
        "t20_match_vs_state": t20_mvs,
        "odi_match_vs_state": odi_mvs,
        "live_feed_db": feed_audit,
    }, indent=2))


if __name__ == "__main__":
    main()
