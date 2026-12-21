"""
Task 25: Multi-Window Expanding-Origin Chronological Validation & Feature Ablation Study.
LOCAL DEV ONLY (read-only against localhost:5432). Never modifies protected champions.

Evaluates 4 non-overlapping unseen future windows:
  W1: train < 2022-01-01 | test 2022-01-01 .. 2022-12-31
  W2: train < 2023-01-01 | test 2023-01-01 .. 2023-12-31
  W3: train < 2024-01-01 | test 2024-01-01 .. 2024-12-31
  W4: train < 2025-01-01 | test 2025-01-01 .. latest (recent unseen holdout)

Ablation groups (strictly leak-free using previous-match XI ONLY):
  - baselineV18 (47 feat)
  - v18_plus_batter (47 + 4 feat)
  - v18_plus_bowler (47 + 4 feat)
  - v18_plus_combined (47 + 11 feat)
"""
import hashlib
import json
import os
import pickle
import sys
import time
from collections import defaultdict, deque

import numpy as np
import pandas as pd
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

CAND_PATH = os.path.join(REPO_ROOT, "data", "models", "candidates", "cand_task25_v18_expanding.pkl")
REPORT_PATH = os.path.join(REPO_ROOT, "data", "reports", "task25_validation_results.json")

WINDOWS = [
    ("W1_2022", "2022-01-01", "2022-12-31"),
    ("W2_2023", "2023-01-01", "2023-12-31"),
    ("W3_2024", "2024-01-01", "2024-12-31"),
    ("W4_2025_2026", "2025-01-01", "2026-12-31"),
]

BATTER_COLS = ["t1_prevxi_bat_runs_5", "t2_prevxi_bat_runs_5", "t1_prevxi_sr_5", "t2_prevxi_sr_5"]
BOWLER_COLS = ["t1_prevxi_bowl_econ_5", "t2_prevxi_bowl_econ_5", "t1_prevxi_bowl_wkts_5", "t2_prevxi_bowl_wkts_5"]
DEPTH_COLS = ["t1_prevxi_cov_pct", "t2_prevxi_cov_pct", "prevxi_runs_diff"]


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
    preds = (p_clip >= 0.5).astype(int)
    return {
        "n": int(len(y_true)),
        "accuracy": float(round(accuracy_score(y_true, preds), 5)),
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


def build_strict_prevxi_features(conn, match_ids_ordered: list[int], match_meta: dict) -> pd.DataFrame:
    bat_by_match = defaultdict(list)
    with conn.cursor() as cur:
        cur.execute("""
            SELECT bs.match_id, i.batting_team_id, bs.player_id, bs.runs, bs.balls_faced
            FROM batting_scorecards bs
            JOIN match_innings i ON i.id = bs.innings_id
            ORDER BY bs.match_id
        """)
        for mid, tid, pid, runs, balls in cur.fetchall():
            bat_by_match[mid].append((tid, pid, runs or 0, balls or 0))

    bowl_by_match = defaultdict(list)
    with conn.cursor() as cur:
        cur.execute("""
            SELECT bw.match_id, i.bowling_team_id, bw.player_id, bw.runs_conceded, bw.legal_balls, bw.wickets
            FROM bowling_scorecards bw
            JOIN match_innings i ON i.id = bw.innings_id
            ORDER BY bw.match_id
        """)
        for mid, tid, pid, rc, lb, wk in cur.fetchall():
            bowl_by_match[mid].append((tid, pid, rc or 0, lb or 0, wk or 0))

    bat_hist = defaultdict(lambda: deque(maxlen=5))
    bowl_hist = defaultdict(lambda: deque(maxlen=5))
    last_bat_xi = {}
    last_bowl_xi = {}

    rows = []
    for mid in match_ids_ordered:
        t1, t2 = match_meta[mid]
        def bat_stats(team_id):
            runs, sr = [], []
            seen, prior = 0, 0
            for pid in last_bat_xi.get(team_id, []):
                seen += 1
                h = bat_hist.get(pid)
                if h:
                    prior += 1
                    tr, tb = sum(x[0] for x in h), sum(x[1] for x in h)
                    runs.append(tr / len(h))
                    if tb >= 10:
                        sr.append(tr * 100.0 / tb)
            return (float(np.mean(runs)) if runs else 0.0), (float(np.mean(sr)) if sr else 0.0), ((prior / seen) if seen else 0.0)

        def bowl_stats(team_id):
            econ, wkts = [], []
            for pid in last_bowl_xi.get(team_id, []):
                h = bowl_hist.get(pid)
                if h:
                    trc, tlb, tw = sum(x[0] for x in h), sum(x[1] for x in h), sum(x[2] for x in h)
                    wkts.append(tw / len(h))
                    if tlb >= 12:
                        econ.append(trc * 6.0 / tlb)
            return (float(np.mean(econ)) if econ else 0.0), (float(np.mean(wkts)) if wkts else 0.0)

        t1_r, t1_sr, t1_cov = bat_stats(t1)
        t2_r, t2_sr, t2_cov = bat_stats(t2)
        t1_ec, t1_wk = bowl_stats(t1)
        t2_ec, t2_wk = bowl_stats(t2)

        rows.append({
            "match_id": mid,
            "t1_prevxi_bat_runs_5": t1_r,
            "t2_prevxi_bat_runs_5": t2_r,
            "t1_prevxi_sr_5": t1_sr,
            "t2_prevxi_sr_5": t2_sr,
            "t1_prevxi_bowl_econ_5": t1_ec,
            "t2_prevxi_bowl_econ_5": t2_ec,
            "t1_prevxi_bowl_wkts_5": t1_wk,
            "t2_prevxi_bowl_wkts_5": t2_wk,
            "t1_prevxi_cov_pct": t1_cov,
            "t2_prevxi_cov_pct": t2_cov,
            "prevxi_runs_diff": t1_r - t2_r,
        })

        # Update histories AFTER feature computation
        cb = defaultdict(list)
        for tid, pid, runs, balls in bat_by_match.get(mid, []):
            bat_hist[pid].append((runs, balls))
            cb[tid].append(pid)
        for tid, pids in cb.items():
            last_bat_xi[tid] = pids

        cw = defaultdict(list)
        for tid, pid, rc, lb, wk in bowl_by_match.get(mid, []):
            bowl_hist[pid].append((rc, lb, wk))
            cw[tid].append(pid)
        for tid, pids in cw.items():
            last_bowl_xi[tid] = pids

    return pd.DataFrame(rows)


def fit_predict_xgb(tr_df, te_df, cols):
    clf = xgb.XGBClassifier(
        n_estimators=250, max_depth=4, learning_rate=0.035,
        subsample=0.85, colsample_bytree=0.80, eval_metric="logloss",
        random_state=42, n_jobs=4,
    )
    clf.fit(tr_df[cols].fillna(0.0).to_numpy(dtype=np.float32), tr_df["target_t1_win"].astype(int).to_numpy())
    probs = clf.predict_proba(te_df[cols].fillna(0.0).to_numpy(dtype=np.float32))[:, 1]
    return clf, probs


def main():
    load_dotenv(os.path.join(REPO_ROOT, "backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    print("=== Task 25 Expanding-Window Chronological Validation ===")
    conn = psycopg2.connect(db_url.split("?")[0], cursor_factory=RealDictCursor)
    matches = load_chronological_matches(conn)
    pms = load_player_match_stats_by_match(conn)
    conn.close()

    df = build_leakage_free_dataset_v2(matches, pms)
    match_meta = {m["id"]: (m["team1_id"], m["team2_id"]) for m in matches}

    conn2 = psycopg2.connect(db_url.split("?")[0])
    pf = build_strict_prevxi_features(conn2, df["match_id"].tolist(), match_meta)
    conn2.close()

    merged = df.merge(pf, on="match_id", how="left")
    merged["match_date_str"] = merged["match_date"].astype(str).str.slice(0, 10)

    configs = {
        "baselineV18_47": FEATURE_COLUMNS_V2,
        "v18_plus_batter_51": FEATURE_COLUMNS_V2 + BATTER_COLS,
        "v18_plus_bowler_51": FEATURE_COLUMNS_V2 + BOWLER_COLS,
        "v18_plus_combined_58": FEATURE_COLUMNS_V2 + BATTER_COLS + BOWLER_COLS + DEPTH_COLS,
    }

    window_results = []
    pooled_y = []
    pooled_fmt = []
    pooled_preds = {k: [] for k in configs}
    last_comb_model = None

    for wname, start_dt, end_dt in WINDOWS:
        tr = merged[merged["match_date_str"] < start_dt]
        te = merged[(merged["match_date_str"] >= start_dt) & (merged["match_date_str"] <= end_dt)]
        if len(te) < 50:
            continue
        y_te = te["target_t1_win"].astype(int).to_numpy()
        preds_map = {}
        metrics_map = {}
        for cname, cols in configs.items():
            clf, probs = fit_predict_xgb(tr, te, cols)
            preds_map[cname] = probs
            metrics_map[cname] = eval_metrics(y_te, probs)
            pooled_preds[cname].append(probs)
            if wname == WINDOWS[-1][0] and cname == "v18_plus_combined_58":
                last_comb_model = clf

        pooled_y.append(y_te)
        pooled_fmt.append(te["format"].str.upper().to_numpy())

        boot_comb = paired_bootstrap(y_te, preds_map["baselineV18_47"], preds_map["v18_plus_combined_58"])
        window_results.append({
            "window": wname,
            "trainEnd": start_dt,
            "trainSamples": int(len(tr)),
            "testRange": f"{start_dt} to {end_dt}",
            "testSamples": int(len(te)),
            "models": metrics_map,
            "combinedVsBaseline": boot_comb,
        })
        print(f"  {wname}: n_tr={len(tr)}, n_te={len(te)} | V18={metrics_map['baselineV18_47']['accuracy']*100:.2f}% | +Bat={metrics_map['v18_plus_batter_51']['accuracy']*100:.2f}% | +Bowl={metrics_map['v18_plus_bowler_51']['accuracy']*100:.2f}% | +Comb={metrics_map['v18_plus_combined_58']['accuracy']*100:.2f}% (d={boot_comb['accDelta']*100:+.2f}pp, p={boot_comb['accPValue']})")

    y_all = np.concatenate(pooled_y)
    fmt_all = np.concatenate(pooled_fmt)
    p_all = {k: np.concatenate(v) for k, v in pooled_preds.items()}

    pooled_metrics = {k: eval_metrics(y_all, p_all[k]) for k in configs}
    pooled_ablation_vs_base = {
        k: paired_bootstrap(y_all, p_all["baselineV18_47"], p_all[k])
        for k in configs if k != "baselineV18_47"
    }

    by_format = {}
    for fmt in ["T20", "ODI", "Test"]:
        mask = fmt_all == fmt.upper()
        if mask.sum() >= 50:
            by_format[fmt] = {
                k: eval_metrics(y_all[mask], p_all[k][mask]) for k in configs
            }

    # Save candidate separately (NEVER touches champion!)
    os.makedirs(os.path.dirname(CAND_PATH), exist_ok=True)
    with open(CAND_PATH, "wb") as f:
        pickle.dump({"model": last_comb_model, "features": configs["v18_plus_combined_58"], "label": "cand_task25_v18_expanding"}, f)
    cand_sha = hashlib.sha256(open(CAND_PATH, "rb").read()).hexdigest()

    comb_boot = pooled_ablation_vs_base["v18_plus_combined_58"]
    sig_improve = bool(comb_boot["accDelta"] > 0 and comb_boot["accPValue"] < 0.05 and pooled_metrics["v18_plus_combined_58"]["logLoss"] < pooled_metrics["baselineV18_47"]["logLoss"])

    report = {
        "experimentId": "task25_expanding_window_validation",
        "executedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "leakageGuarantee": "4 non-overlapping expanding chronological windows; previous-match XI ONLY; zero current-match scorecards/order/outcomes.",
        "task24RejectedLeakageNote": "Initial Task 24 draft (79.24%) was REJECTED due to batting_scorecards participation leakage and is preserved only in history as an invalidated experiment.",
        "windows": window_results,
        "pooledMetrics": pooled_metrics,
        "pooledAblationVsBaseline": pooled_ablation_vs_base,
        "pooledByFormat": by_format,
        "candidateArtifact": {
            "path": "data/models/candidates/cand_task25_v18_expanding.pkl",
            "sha256": cand_sha,
        },
        "recommendation": "CANDIDATE_SHOWS_SIGNIFICANT_GAIN_FOR_REVIEW" if sig_improve else "RETAIN_V18_CHAMPION (no consistent statistically significant gain across windows)",
    }

    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print("\n=== POOLED RESULTS (4 NON-OVERLAPPING WINDOWS, n=" + str(len(y_all)) + ") ===")
    for k, m in pooled_metrics.items():
        extra = ""
        if k in pooled_ablation_vs_base:
            b = pooled_ablation_vs_base[k]
            extra = f" | dAcc={b['accDelta']*100:+.2f}pp (p={b['accPValue']}) dLL={b['logLossDelta']:+.5f}"
        print(f"  {k}: Acc={m['accuracy']*100:.2f}% LL={m['logLoss']} Brier={m['brier']} ECE={m['ece']}{extra}")
    print("RECOMMENDATION:", report["recommendation"])


if __name__ == "__main__":
    main()
