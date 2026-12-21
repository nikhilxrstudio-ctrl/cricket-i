"""
Task 24: Controlled Point-in-Time-Safe V18 Candidate Prediction Experiment.
Compares:
  1. Baseline V18 XGBoost (exact 47 features from feature_engineering.py)
  2. Candidate A: V18 + Rolling Recent-5 Player Form & Economy (strictly prior matches)
  3. Candidate B: V18 + Recent-5 Form + Prior Coverage & Strike-Rate features

Strict protection:
  - NEVER touches data/models/match_winner_model.pkl or live_t20_chase_model.pkl.
  - Saves candidate model & report separately under data/models/candidates/ & data/reports/.
  - Read-only against localhost:5432 PostgreSQL.
  - Strict chronological 70% train / 30% untouched holdout split (zero overlap).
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

CAND_MODEL_PATH = os.path.join(REPO_ROOT, "data", "models", "candidates", "cand_task24_v18_player_intel.pkl")
REPORT_PATH = os.path.join(REPO_ROOT, "data", "reports", "task24_experiment_results.json")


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
    preds = (probs >= 0.5).astype(int)
    p_clip = np.clip(probs, 1e-6, 1 - 1e-6)
    return {
        "n": int(len(y_true)),
        "accuracy": float(round(accuracy_score(y_true, preds), 5)),
        "logLoss": float(round(log_loss(y_true, p_clip), 5)),
        "brier": float(round(brier_score_loss(y_true, p_clip), 5)),
        "ece": compute_ece(y_true, p_clip),
    }


def paired_bootstrap_delta(y_true: np.ndarray, p_base: np.ndarray, p_cand: np.ndarray, n_boot: int = 1000, seed: int = 42) -> dict:
    rng = np.random.default_rng(seed)
    n = len(y_true)
    base_ok = ((p_base >= 0.5).astype(int) == y_true).astype(float)
    cand_ok = ((p_cand >= 0.5).astype(int) == y_true).astype(float)
    diffs = cand_ok - base_ok
    ll_diff = -(y_true * np.log(np.clip(p_cand, 1e-6, 1 - 1e-6)) + (1 - y_true) * np.log(np.clip(1 - p_cand, 1e-6, 1 - 1e-6))) \
              + (y_true * np.log(np.clip(p_base, 1e-6, 1 - 1e-6)) + (1 - y_true) * np.log(np.clip(1 - p_base, 1e-6, 1 - 1e-6)))

    idx = rng.integers(0, n, size=(n_boot, n))
    acc_boots = diffs[idx].mean(axis=1)
    ll_boots = ll_diff[idx].mean(axis=1)
    p_val_acc = float(min(1.0, 2.0 * min((acc_boots <= 0).mean(), (acc_boots >= 0).mean())))
    return {
        "accDelta": float(round(diffs.mean(), 5)),
        "accDelta95CI": [float(round(np.percentile(acc_boots, 2.5), 5)), float(round(np.percentile(acc_boots, 97.5), 5))],
        "accBootstrapPValue": float(round(p_val_acc, 4)),
        "logLossDelta": float(round(ll_diff.mean(), 5)),
        "logLossDelta95CI": [float(round(np.percentile(ll_boots, 2.5), 5)), float(round(np.percentile(ll_boots, 97.5), 5))],
    }


def build_strict_prior_player_form_features(conn, match_ids_ordered: list[int], match_meta: dict) -> pd.DataFrame:
    """
    Strictly point-in-time rolling last-5 player batting & bowling features.
    For every match m, features are computed from player deques BEFORE updating deques with match m's stats.
    """
    print("  Loading chronological batting/bowling scorecards for strict prior form...")
    t0 = time.time()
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
    print(f"  Loaded scorecards in {time.time()-t0:.2f}s")

    bat_hist = defaultdict(lambda: deque(maxlen=5))   # pid -> [(runs, balls), ...]
    bowl_hist = defaultdict(lambda: deque(maxlen=5))  # pid -> [(rc, lb, wk), ...]
    last_team_bat_xi = {}   # team_id -> list of player_ids from the team's PREVIOUS match (ZERO current-match leakage!)
    last_team_bowl_xi = {}  # team_id -> list of player_ids from the team's PREVIOUS match

    rows = []
    for mid in match_ids_ordered:
        t1, t2 = match_meta[mid]
        t1_bat_runs, t2_bat_runs = [], []
        t1_sr, t2_sr = [], []
        t1_seen, t1_prior, t2_seen, t2_prior = 0, 0, 0, 0

        # Use ONLY the team's PREVIOUS match XI (100% pre-match, does NOT know who batted or how many wickets fell!)
        for pid in last_team_bat_xi.get(t1, []):
            t1_seen += 1
            h = bat_hist.get(pid)
            if h:
                t1_prior += 1
                tot_r = sum(x[0] for x in h)
                tot_b = sum(x[1] for x in h)
                t1_bat_runs.append(tot_r / len(h))
                if tot_b >= 10:
                    t1_sr.append(tot_r * 100.0 / tot_b)

        for pid in last_team_bat_xi.get(t2, []):
            t2_seen += 1
            h = bat_hist.get(pid)
            if h:
                t2_prior += 1
                tot_r = sum(x[0] for x in h)
                tot_b = sum(x[1] for x in h)
                t2_bat_runs.append(tot_r / len(h))
                if tot_b >= 10:
                    t2_sr.append(tot_r * 100.0 / tot_b)

        t1_econ, t2_econ = [], []
        for pid in last_team_bowl_xi.get(t1, []):
            h = bowl_hist.get(pid)
            if h:
                tot_rc = sum(x[0] for x in h)
                tot_lb = sum(x[1] for x in h)
                if tot_lb >= 12:
                    t1_econ.append(tot_rc * 6.0 / tot_lb)
        for pid in last_team_bowl_xi.get(t2, []):
            h = bowl_hist.get(pid)
            if h:
                tot_rc = sum(x[0] for x in h)
                tot_lb = sum(x[1] for x in h)
                if tot_lb >= 12:
                    t2_econ.append(tot_rc * 6.0 / tot_lb)

        t1_fr = float(np.mean(t1_bat_runs)) if t1_bat_runs else 0.0
        t2_fr = float(np.mean(t2_bat_runs)) if t2_bat_runs else 0.0
        t1_fe = float(np.mean(t1_econ)) if t1_econ else 0.0
        t2_fe = float(np.mean(t2_econ)) if t2_econ else 0.0
        t1_fsr = float(np.mean(t1_sr)) if t1_sr else 0.0
        t2_fsr = float(np.mean(t2_sr)) if t2_sr else 0.0

        rows.append({
            "match_id": mid,
            "t1_squad_form_runs_5": t1_fr,
            "t2_squad_form_runs_5": t2_fr,
            "squad_form_runs_diff": t1_fr - t2_fr,
            "t1_squad_form_econ_5": t1_fe,
            "t2_squad_form_econ_5": t2_fe,
            "squad_form_econ_diff": t2_fe - t1_fe,  # positive favors t1 (lower economy)
            "t1_squad_sr_prior": t1_fsr,
            "t2_squad_sr_prior": t2_fsr,
            "squad_sr_diff": t1_fsr - t2_fsr,
            "t1_form_cov_pct": (t1_prior / t1_seen) if t1_seen else 0.0,
            "t2_form_cov_pct": (t2_prior / t2_seen) if t2_seen else 0.0,
        })

        # NOW update deques AND previous-match XI lists AFTER computing features for match m (ZERO LEAKAGE!)
        cur_bat_xi = defaultdict(list)
        for tid, pid, runs, balls in bat_by_match.get(mid, []):
            bat_hist[pid].append((runs, balls))
            cur_bat_xi[tid].append(pid)
        for tid, pids in cur_bat_xi.items():
            last_team_bat_xi[tid] = pids

        cur_bowl_xi = defaultdict(list)
        for tid, pid, rc, lb, wk in bowl_by_match.get(mid, []):
            bowl_hist[pid].append((rc, lb, wk))
            cur_bowl_xi[tid].append(pid)
        for tid, pids in cur_bowl_xi.items():
            last_team_bowl_xi[tid] = pids

    return pd.DataFrame(rows)


def main():
    load_dotenv(os.path.join(REPO_ROOT, "backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    print("=== Task 24 Controlled V18 Candidate Experiment ===")
    conn = psycopg2.connect(db_url.split("?")[0], cursor_factory=RealDictCursor)
    matches = load_chronological_matches(conn)
    pms = load_player_match_stats_by_match(conn)
    conn.close()
    print(f"  Loaded {len(matches)} chronological matches")
    df = build_leakage_free_dataset_v2(matches, pms)

    # Load match_ids & team ids with plain cursor for player form join
    conn2 = psycopg2.connect(db_url.split("?")[0])
    match_ids = df["match_id"].tolist()
    match_meta = {m["id"]: (m["team1_id"], m["team2_id"]) for m in matches}
    pf_df = build_strict_prior_player_form_features(conn2, match_ids, match_meta)
    conn2.close()

    merged = df.merge(pf_df, on="match_id", how="left")

    new_form_cols = [
        "t1_squad_form_runs_5", "t2_squad_form_runs_5", "squad_form_runs_diff",
        "t1_squad_form_econ_5", "t2_squad_form_econ_5", "squad_form_econ_diff",
    ]
    new_cov_cols = [
        "t1_squad_sr_prior", "t2_squad_sr_prior", "squad_sr_diff",
        "t1_form_cov_pct", "t2_form_cov_pct",
    ]

    # Strict chronological 70% train / 30% untouched holdout split
    split_idx = int(len(merged) * 0.70)
    train_df = merged.iloc[:split_idx].copy()
    test_df = merged.iloc[split_idx:].copy()

    y_train = train_df["target_t1_win"].astype(int).to_numpy()
    y_test = test_df["target_t1_win"].astype(int).to_numpy()

    def fit_xgb(cols):
        X_tr = train_df[cols].fillna(0.0).to_numpy(dtype=np.float32)
        X_te = test_df[cols].fillna(0.0).to_numpy(dtype=np.float32)
        clf = xgb.XGBClassifier(
            n_estimators=250,
            max_depth=4,
            learning_rate=0.035,
            subsample=0.85,
            colsample_bytree=0.80,
            eval_metric="logloss",
            random_state=42,
            n_jobs=4,
        )
        clf.fit(X_tr, y_train)
        return clf, clf.predict_proba(X_te)[:, 1]

    print(f"  Train n={len(train_df)} ({train_df['match_date'].min()} -> {train_df['match_date'].max()})")
    print(f"  Test  n={len(test_df)} ({test_df['match_date'].min()} -> {test_df['match_date'].max()})")

    base_model, p_base = fit_xgb(FEATURE_COLUMNS_V2)
    candA_cols = FEATURE_COLUMNS_V2 + new_form_cols
    candA_model, p_candA = fit_xgb(candA_cols)
    candB_cols = FEATURE_COLUMNS_V2 + new_form_cols + new_cov_cols
    candB_model, p_candB = fit_xgb(candB_cols)

    m_base = eval_metrics(y_test, p_base)
    m_candA = eval_metrics(y_test, p_candA)
    m_candB = eval_metrics(y_test, p_candB)

    boot_A = paired_bootstrap_delta(y_test, p_base, p_candA)
    boot_B = paired_bootstrap_delta(y_test, p_base, p_candB)

    # Format breakdowns
    by_format = {}
    for fmt in ["T20", "ODI", "Test"]:
        mask = (test_df["format"].str.upper() == fmt.upper()).to_numpy()
        if mask.sum() >= 20:
            by_format[fmt] = {
                "baselineV18": eval_metrics(y_test[mask], p_base[mask]),
                "candidateA_form": eval_metrics(y_test[mask], p_candA[mask]),
                "candidateB_form_sr_cov": eval_metrics(y_test[mask], p_candB[mask]),
            }

    # Feature coverage on test set
    test_cov = {
        "t1FormCovMeanPct": float(round(test_df["t1_form_cov_pct"].mean() * 100.0, 2)),
        "t2FormCovMeanPct": float(round(test_df["t2_form_cov_pct"].mean() * 100.0, 2)),
        "matchesWithBothSquadsPriorFormPct": float(round(((test_df["t1_form_cov_pct"] > 0) & (test_df["t2_form_cov_pct"] > 0)).mean() * 100.0, 2)),
    }

    # Save candidate artifact separately (NEVER touches champion!)
    os.makedirs(os.path.dirname(CAND_MODEL_PATH), exist_ok=True)
    with open(CAND_MODEL_PATH, "wb") as f:
        pickle.dump({"model": candB_model, "features": candB_cols, "label": "cand_task24_v18_player_intel"}, f)

    cand_sha = hashlib.sha256(open(CAND_MODEL_PATH, "rb").read()).hexdigest()
    promoted = bool(boot_B["accDelta"] > 0 and boot_B["accBootstrapPValue"] < 0.05 and m_candB["logLoss"] < m_base["logLoss"])

    report = {
        "experimentId": "task24_v18_player_intel_ablation",
        "executedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "leakageGuarantee": "Strict chronological 70/30 split; rolling last-5 player stats computed BEFORE appending current match.",
        "split": {
            "trainSamples": int(len(train_df)),
            "trainDateRange": f"{train_df['match_date'].min()} to {train_df['match_date'].max()}",
            "testSamples": int(len(test_df)),
            "testDateRange": f"{test_df['match_date'].min()} to {test_df['match_date'].max()}",
        },
        "featureCoverageOnTest": test_cov,
        "models": {
            "baselineV18_47feat": m_base,
            "candidateA_plusForm_53feat": {**m_candA, "pairedVsBaseline": boot_A},
            "candidateB_plusFormSrCov_58feat": {**m_candB, "pairedVsBaseline": boot_B},
        },
        "byFormat": by_format,
        "candidateArtifact": {
            "path": "data/models/candidates/cand_task24_v18_player_intel.pkl",
            "sha256": cand_sha,
        },
        "recommendation": "PROMOTE_CANDIDATE_FOR_REVIEW" if promoted else "RETAIN_V18_CHAMPION (no statistically significant improvement over baseline)",
    }

    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
