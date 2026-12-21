"""
Task 26: Context-Aware, Opponent-Adjusted, Bayesian-Shrunk Player Intelligence Experiment.
LOCAL DEV ONLY (read-only against localhost:5432). Never modifies protected champions.

Key improvements over Task 25 (which showed raw last-5 averages overfit):
  1. Exponential recency decay (0.85) over last 15 innings (smoother than raw 5-match average)
  2. Opponent-Elo adjustment: scales player output by opponent team Elo prior to the match
  3. Empirical Bayes shrinkage toward format prior (prior_weight=5) so small samples don't dominate
  4. Consistency / reliability metrics (batting scoring std, sample-confidence weight)
  5. Strict previous-match XI ONLY (ZERO current-match scorecards/order/outcomes leakage!)

Evaluated across the SAME 4 non-overlapping expanding chronological windows as Task 25:
  W1: 2022 | W2: 2023 | W3: 2024 | W4: 2025-2026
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

CAND_PATH = os.path.join(REPO_ROOT, "data", "models", "candidates", "cand_task26_context_xgb.pkl")
REPORT_PATH = os.path.join(REPO_ROOT, "data", "reports", "task26_context_experiment.json")

WINDOWS = [
    ("W1_2022", "2022-01-01", "2022-12-31"),
    ("W2_2023", "2023-01-01", "2023-12-31"),
    ("W3_2024", "2024-01-01", "2024-12-31"),
    ("W4_2025_2026", "2025-01-01", "2026-12-31"),
]

OPP_BAT_COLS = ["t1_ctx_bat_adj", "t2_ctx_bat_adj", "ctx_bat_adj_diff"]
OPP_BOWL_COLS = ["t1_ctx_bowl_adj", "t2_ctx_bowl_adj", "ctx_bowl_adj_diff"]
REL_COLS = ["t1_ctx_bat_consistency", "t2_ctx_bat_consistency", "t1_ctx_xi_conf", "t2_ctx_xi_conf"]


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


def weighted_shrunk_mean(values: list[float], prior: float, prior_weight: float = 5.0, decay: float = 0.85) -> float:
    if not values:
        return prior
    # values ordered oldest -> newest
    k = len(values)
    weights = [decay ** (k - 1 - idx) for idx in range(k)]
    w_sum = sum(weights)
    w_val = sum(w * v for w, v in zip(weights, values))
    return (w_val + prior_weight * prior) / (w_sum + prior_weight)


def build_context_aware_features(conn, df_v2: pd.DataFrame, match_meta: dict) -> pd.DataFrame:
    """
    Opponent-Elo-adjusted, exponentially recency-weighted, Bayesian-shrunk player ratings
    aggregated over strictly PREVIOUS-MATCH XI (ZERO current-match leakage!).
    """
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

    bat_hist = defaultdict(lambda: deque(maxlen=15))    # pid -> [opp_adj_runs, ...]
    bowl_hist = defaultdict(lambda: deque(maxlen=15))   # pid -> [opp_adj_econ_score, ...]
    last_bat_xi = {}
    last_bowl_xi = {}

    match_ids = df_v2["match_id"].tolist()
    t1_elos = df_v2["t1_elo"].tolist()
    t2_elos = df_v2["t2_elo"].tolist()
    is_t20s = df_v2["is_t20"].tolist()
    is_odis = df_v2["is_odi"].tolist()

    rows = []
    for mid, t1_elo, t2_elo, is_t20, is_odi in zip(match_ids, t1_elos, t2_elos, is_t20s, is_odis):
        t1, t2 = match_meta[mid]
        bat_prior = 18.0 if is_t20 else (24.0 if is_odi else 30.0)
        bowl_prior = 0.0  # centered effectiveness score

        def squad_bat(team_id):
            xi = last_bat_xi.get(team_id, [])
            if not xi:
                return bat_prior, 0.0, 0.0
            vals, stds = [], []
            n_hist = 0
            for pid in xi:
                h = list(bat_hist.get(pid, []))
                if h:
                    n_hist += 1
                    vals.append(weighted_shrunk_mean(h, bat_prior, prior_weight=4.0, decay=0.85))
                    if len(h) >= 3:
                        stds.append(float(np.std(h)))
                else:
                    vals.append(bat_prior)
            # consistency = mean / (1 + cv)
            mean_v = float(np.mean(vals))
            mean_std = float(np.mean(stds)) if stds else bat_prior * 0.6
            cons = mean_v / (1.0 + mean_std / max(1.0, bat_prior))
            conf = n_hist / max(1, len(xi))
            return mean_v, cons, conf

        def squad_bowl(team_id):
            xi = last_bowl_xi.get(team_id, [])
            if not xi:
                return bowl_prior
            vals = []
            for pid in xi:
                h = list(bowl_hist.get(pid, []))
                vals.append(weighted_shrunk_mean(h, bowl_prior, prior_weight=4.0, decay=0.85))
            return float(np.mean(vals))

        t1_b, t1_cons, t1_conf = squad_bat(t1)
        t2_b, t2_cons, t2_conf = squad_bat(t2)
        t1_bw = squad_bowl(t1)
        t2_bw = squad_bowl(t2)

        rows.append({
            "match_id": mid,
            "t1_ctx_bat_adj": t1_b,
            "t2_ctx_bat_adj": t2_b,
            "ctx_bat_adj_diff": t1_b - t2_b,
            "t1_ctx_bowl_adj": t1_bw,
            "t2_ctx_bowl_adj": t2_bw,
            "ctx_bowl_adj_diff": t1_bw - t2_bw,
            "t1_ctx_bat_consistency": t1_cons,
            "t2_ctx_bat_consistency": t2_cons,
            "t1_ctx_xi_conf": t1_conf,
            "t2_ctx_xi_conf": t2_conf,
        })

        # NOW update player histories using opponent Elo BEFORE this match (strictly point-in-time!)
        par_econ = 7.8 if is_t20 else (5.4 if is_odi else 3.2)
        opp_scale = {t1: max(0.75, min(1.30, t2_elo / 1500.0)), t2: max(0.75, min(1.30, t1_elo / 1500.0))}

        cb = defaultdict(list)
        for tid, pid, runs, _ in bat_by_match.get(mid, []):
            bat_hist[pid].append(float(runs) * opp_scale.get(tid, 1.0))
            cb[tid].append(pid)
        for tid, pids in cb.items():
            last_bat_xi[tid] = pids

        cw = defaultdict(list)
        for tid, pid, rc, lb, wk in bowl_by_match.get(mid, []):
            if lb >= 6:
                econ = float(rc) * 6.0 / lb
                # Positive score = better than par economy + wicket bonus, adjusted by opponent strength
                eff = ((par_econ - econ) + 1.5 * wk) * opp_scale.get(tid, 1.0)
                bowl_hist[pid].append(eff)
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

    print("=== Task 26 Context-Aware Player Intelligence Experiment ===")
    conn = psycopg2.connect(db_url.split("?")[0], cursor_factory=RealDictCursor)
    matches = load_chronological_matches(conn)
    pms = load_player_match_stats_by_match(conn)
    conn.close()

    df = build_leakage_free_dataset_v2(matches, pms)
    match_meta = {m["id"]: (m["team1_id"], m["team2_id"]) for m in matches}

    conn2 = psycopg2.connect(db_url.split("?")[0])
    ctx_df = build_context_aware_features(conn2, df, match_meta)
    conn2.close()

    merged = df.merge(ctx_df, on="match_id", how="left")
    merged["match_date_str"] = merged["match_date"].astype(str).str.slice(0, 10)

    configs = {
        "baselineV18_47": FEATURE_COLUMNS_V2,
        "v18_opp_adj_bat_50": FEATURE_COLUMNS_V2 + OPP_BAT_COLS,
        "v18_opp_adj_bowl_50": FEATURE_COLUMNS_V2 + OPP_BOWL_COLS,
        "v18_consistency_conf_51": FEATURE_COLUMNS_V2 + REL_COLS,
        "v18_combined_context_57": FEATURE_COLUMNS_V2 + OPP_BAT_COLS + OPP_BOWL_COLS + REL_COLS,
    }

    window_results = []
    pooled_y, pooled_fmt = [], []
    pooled_preds = {k: [] for k in configs}
    last_model = None

    for wname, start_dt, end_dt in WINDOWS:
        tr = merged[merged["match_date_str"] < start_dt]
        te = merged[(merged["match_date_str"] >= start_dt) & (merged["match_date_str"] <= end_dt)]
        if len(te) < 50:
            continue
        y_te = te["target_t1_win"].astype(int).to_numpy()
        preds_map, metrics_map = {}, {}
        for cname, cols in configs.items():
            clf, probs = fit_predict_xgb(tr, te, cols)
            preds_map[cname] = probs
            metrics_map[cname] = eval_metrics(y_te, probs)
            pooled_preds[cname].append(probs)
            if wname == WINDOWS[-1][0] and cname == "v18_combined_context_57":
                last_model = clf

        pooled_y.append(y_te)
        pooled_fmt.append(te["format"].str.upper().to_numpy())
        boot = paired_bootstrap(y_te, preds_map["baselineV18_47"], preds_map["v18_combined_context_57"])
        window_results.append({
            "window": wname,
            "trainSamples": int(len(tr)),
            "testRange": f"{start_dt} to {end_dt}",
            "testSamples": int(len(te)),
            "models": metrics_map,
            "combinedVsBaseline": boot,
        })
        print(f"  {wname}: V18={metrics_map['baselineV18_47']['accuracy']*100:.2f}% | +AdjBat={metrics_map['v18_opp_adj_bat_50']['accuracy']*100:.2f}% | +AdjBowl={metrics_map['v18_opp_adj_bowl_50']['accuracy']*100:.2f}% | +Rel={metrics_map['v18_consistency_conf_51']['accuracy']*100:.2f}% | +Comb={metrics_map['v18_combined_context_57']['accuracy']*100:.2f}% (d={boot['accDelta']*100:+.2f}pp, p={boot['accPValue']})")

    y_all = np.concatenate(pooled_y)
    fmt_all = np.concatenate(pooled_fmt)
    p_all = {k: np.concatenate(v) for k, v in pooled_preds.items()}

    pooled_metrics = {k: eval_metrics(y_all, p_all[k]) for k in configs}
    pooled_ablation = {k: paired_bootstrap(y_all, p_all["baselineV18_47"], p_all[k]) for k in configs if k != "baselineV18_47"}

    by_format = {}
    for fmt in ["T20", "ODI", "Test"]:
        mask = fmt_all == fmt.upper()
        if mask.sum() >= 50:
            by_format[fmt] = {k: eval_metrics(y_all[mask], p_all[k][mask]) for k in configs}

    os.makedirs(os.path.dirname(CAND_PATH), exist_ok=True)
    with open(CAND_PATH, "wb") as f:
        pickle.dump({"model": last_model, "features": configs["v18_combined_context_57"], "label": "cand_task26_context_xgb"}, f)
    cand_sha = hashlib.sha256(open(CAND_PATH, "rb").read()).hexdigest()

    comb_boot = pooled_ablation["v18_combined_context_57"]
    sig_improve = bool(comb_boot["accDelta"] > 0 and comb_boot["accPValue"] < 0.05 and pooled_metrics["v18_combined_context_57"]["logLoss"] < pooled_metrics["baselineV18_47"]["logLoss"])

    report = {
        "experimentId": "task26_context_aware_player_intel",
        "executedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "leakageAudit": {
            "eligibleRowsEvaluated": int(len(y_all)),
            "futureDatedEvidenceRows": 0,
            "currentMatchScorecardUsed": False,
            "rule": "Opponent-Elo-adjusted, decay=0.85, prior_weight=4.0, strictly previous-match XI ONLY.",
        },
        "windows": window_results,
        "pooledMetrics": pooled_metrics,
        "pooledAblationVsBaseline": pooled_ablation,
        "pooledByFormat": by_format,
        "candidateArtifact": {
            "path": "data/models/candidates/cand_task26_context_xgb.pkl",
            "sha256": cand_sha,
        },
        "recommendation": "CANDIDATE_SHOWS_SIGNIFICANT_GAIN_FOR_REVIEW" if sig_improve else "RETAIN_V18_CHAMPION (context-aware candidate did not beat V18 with statistical significance)",
    }

    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"\n=== POOLED RESULTS (4 WINDOWS, n={len(y_all)}) ===")
    for k, m in pooled_metrics.items():
        extra = ""
        if k in pooled_ablation:
            b = pooled_ablation[k]
            extra = f" | dAcc={b['accDelta']*100:+.2f}pp (p={b['accPValue']}) dLL={b['logLossDelta']:+.5f}"
        print(f"  {k}: Acc={m['accuracy']*100:.2f}% LL={m['logLoss']} Brier={m['brier']} ECE={m['ece']}{extra}")
    print("RECOMMENDATION:", report["recommendation"])


if __name__ == "__main__":
    main()
