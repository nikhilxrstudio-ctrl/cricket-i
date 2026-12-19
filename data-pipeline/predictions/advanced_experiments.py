"""Task 16: Feature ablation (A-D), 6-window comparison, format-specific models, learned ensemble, & model registry."""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from predictions.feature_engineering import (
    FEATURE_COLUMNS_PRE_TOSS,
    build_leakage_free_dataset,
    load_chronological_matches,
)
from predictions.train_and_backtest import (
    GradientBoostedStumpsClassifier,
    StandardizedLogisticRegression,
    evaluate_probs,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
REPORTS_DIR = REPO_ROOT / "data" / "reports"


def confidence_band_calibration(y_true: np.ndarray, y_prob: np.ndarray) -> list[dict]:
    """Evaluate predicted confidence (max(p, 1-p)) vs observed accuracy across bands."""
    conf = np.maximum(y_prob, 1.0 - y_prob)
    pred = (y_prob >= 0.5).astype(int)
    correct = (pred == y_true).astype(float)
    bands = [("50-60%", 0.50, 0.60), ("60-70%", 0.60, 0.70), ("70%+", 0.70, 1.01)]
    out = []
    for label, lo, hi in bands:
        mask = (conf >= lo) & (conf < hi)
        cnt = int(np.sum(mask))
        out.append(
            {
                "band": label,
                "samples": cnt,
                "avgConfidencePct": round(float(np.mean(conf[mask]) * 100), 2) if cnt > 0 else None,
                "observedAccuracyPct": round(float(np.mean(correct[mask]) * 100), 2) if cnt > 0 else None,
            }
        )
    return out


def run_experiments() -> dict:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    with get_connection() as conn:
        matches = load_chronological_matches(conn)

    df = build_leakage_free_dataset(matches)
    df["match_date"] = pd.to_datetime(df["match_date"])
    split_idx = int(len(df) * 0.70)
    train_df = df.iloc[:split_idx].copy()
    test_df = df.iloc[split_idx:].copy()

    y_train = train_df["target_t1_win"].values.astype(float)
    y_test = test_df["target_t1_win"].values.astype(float)

    # 1. Feature Ablation Experiments (A - D) on identical chronological test set
    exp_defs = [
        ("Exp A: Win Rate Baseline", ["t1_win_rate_10", "t2_win_rate_10", "win_rate_diff_10"]),
        (
            "Exp B: + Recent Form & Scoring",
            [
                "t1_win_rate_5", "t1_win_rate_10", "t2_win_rate_5", "t2_win_rate_10", "win_rate_diff_10",
                "t1_avg_runs_10", "t2_avg_runs_10", "avg_runs_diff_10", "t1_avg_conceded_10", "t2_avg_conceded_10",
            ],
        ),
        (
            "Exp C: + Head-to-Head & Format",
            [
                "t1_win_rate_5", "t1_win_rate_10", "t2_win_rate_5", "t2_win_rate_10", "win_rate_diff_10",
                "t1_avg_runs_10", "t2_avg_runs_10", "avg_runs_diff_10", "t1_avg_conceded_10", "t2_avg_conceded_10",
                "h2h_t1_rate_shrunk", "h2h_samples", "is_t20", "is_odi", "is_test",
            ],
        ),
        ("Exp D: All Validated Features (+ Venue)", FEATURE_COLUMNS_PRE_TOSS),
    ]

    ablation_results = []
    for name, cols in exp_defs:
        clf = StandardizedLogisticRegression(l2_reg=10.0, lr=0.15, epochs=650).fit(
            train_df[cols].values.astype(float), y_train
        )
        probs = clf.predict_proba(test_df[cols].values.astype(float))
        m = evaluate_probs(y_test, probs)
        ablation_results.append({"experiment": name, "featureCount": len(cols), **m})

    # 2. 6-Window Historical Comparison on identical test set
    max_train_date = train_df["match_date"].max()
    window_defs = [
        ("Last 1 Year", train_df["match_date"] >= (max_train_date - pd.Timedelta(days=365))),
        ("Last 3 Years", train_df["match_date"] >= (max_train_date - pd.Timedelta(days=1095))),
        ("Last 5 Years", train_df["match_date"] >= (max_train_date - pd.Timedelta(days=1825))),
        ("Last 10 Years", train_df["match_date"] >= (max_train_date - pd.Timedelta(days=3650))),
        ("2015–2026", train_df["match_date"] >= pd.Timestamp("2015-01-01")),
        ("2001–2026 (Full)", pd.Series(True, index=train_df.index)),
    ]
    window_results = []
    for label, mask in window_defs:
        w_tr = train_df[mask]
        if len(w_tr) >= 50:
            clf = StandardizedLogisticRegression(l2_reg=10.0, lr=0.15, epochs=650).fit(
                w_tr[FEATURE_COLUMNS_PRE_TOSS].values.astype(float), w_tr["target_t1_win"].values.astype(float)
            )
            probs = clf.predict_proba(test_df[FEATURE_COLUMNS_PRE_TOSS].values.astype(float))
            m = evaluate_probs(y_test, probs)
            window_results.append({"window": label, "trainSamples": int(len(w_tr)), **m})

    # 3. Format-Specific Models (trained and tested strictly within each format)
    format_models = []
    for fmt_name in ["T20", "ODI", "TEST"]:
        fdf = df[df["format"].str.contains(fmt_name, na=False)].copy()
        if len(fdf) < 100:
            continue
        f_split = int(len(fdf) * 0.70)
        f_tr, f_te = fdf.iloc[:f_split], fdf.iloc[f_split:]
        f_clf = StandardizedLogisticRegression(l2_reg=10.0, lr=0.15, epochs=650).fit(
            f_tr[FEATURE_COLUMNS_PRE_TOSS].values.astype(float), f_tr["target_t1_win"].values.astype(float)
        )
        f_probs = f_clf.predict_proba(f_te[FEATURE_COLUMNS_PRE_TOSS].values.astype(float))
        m = evaluate_probs(f_te["target_t1_win"].values.astype(float), f_probs)
        format_models.append({"format": fmt_name, "trainSamples": int(len(f_tr)), **m})

    # 4. Learned Validation-Weighted Ensemble (LR + Gradient Boosting)
    val_split = int(len(train_df) * 0.80)
    tr_sub, val_sub = train_df.iloc[:val_split], train_df.iloc[val_split:]
    X_tr_sub = tr_sub[FEATURE_COLUMNS_PRE_TOSS].values.astype(float)
    y_tr_sub = tr_sub["target_t1_win"].values.astype(float)
    X_val_sub = val_sub[FEATURE_COLUMNS_PRE_TOSS].values.astype(float)
    y_val_sub = val_sub["target_t1_win"].values.astype(float)

    lr_sub = StandardizedLogisticRegression(l2_reg=10.0, lr=0.15, epochs=650).fit(X_tr_sub, y_tr_sub)
    gb_sub = GradientBoostedStumpsClassifier(n_estimators=60, learning_rate=0.08).fit(X_tr_sub, y_tr_sub)
    p_lr_val = lr_sub.predict_proba(X_val_sub)
    p_gb_val = gb_sub.predict_proba(X_val_sub)

    best_w = 1.0
    best_val_ll = 999.0
    for w in np.linspace(0.0, 1.0, 21):
        blend_val = w * p_lr_val + (1.0 - w) * p_gb_val
        ll = evaluate_probs(y_val_sub, blend_val)["logLoss"]
        if ll < best_val_ll:
            best_val_ll = ll
            best_w = float(w)

    # Fit final LR & GB on full train_df and evaluate learned weight on held-out test_df
    X_tr_full = train_df[FEATURE_COLUMNS_PRE_TOSS].values.astype(float)
    X_te_full = test_df[FEATURE_COLUMNS_PRE_TOSS].values.astype(float)
    lr_full = StandardizedLogisticRegression(l2_reg=10.0, lr=0.15, epochs=650).fit(X_tr_full, y_train)
    gb_full = GradientBoostedStumpsClassifier(n_estimators=60, learning_rate=0.08).fit(X_tr_full, y_train)
    p_lr_test = lr_full.predict_proba(X_te_full)
    p_gb_test = gb_full.predict_proba(X_te_full)
    p_ens_test = best_w * p_lr_test + (1.0 - best_w) * p_gb_test

    ensemble_metrics = evaluate_probs(y_test, p_ens_test)
    ensemble_metrics["learnedLrWeight"] = round(best_w, 2)
    ensemble_metrics["learnedGbWeight"] = round(1.0 - best_w, 2)

    calibration_bands = confidence_band_calibration(y_test, p_ens_test)

    # 5. Register validated models in PostgreSQL prediction_model_versions
    lr_full_metrics = evaluate_probs(y_test, p_lr_test)
    gb_full_metrics = evaluate_probs(y_test, p_gb_test)
    registry_entries = [
        ("logistic_regression", "v16.1", "ALL", "2001-2026", lr_full_metrics, True),
        ("gradient_boosting", "v16.1", "ALL", "2001-2026", gb_full_metrics, False),
        ("learned_ensemble", "v16.1", "ALL", "2001-2026", ensemble_metrics, False),
    ]
    # Activate whichever has lowest out-of-sample logLoss
    best_model_name = min(registry_entries, key=lambda x: x[4]["logLoss"])[0]

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("UPDATE prediction_model_versions SET is_active = false WHERE format = 'ALL'")
            for m_name, ver, fmt, win, metrics, _ in registry_entries:
                is_act = (m_name == best_model_name)
                cur.execute(
                    """
                    INSERT INTO prediction_model_versions (
                      model_name, version, format, training_window, train_samples, test_samples,
                      feature_count, accuracy, log_loss, brier_score, ece, is_active, artifact_path, metrics_json
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    ON CONFLICT (model_name, version, format) DO UPDATE
                    SET train_samples = EXCLUDED.train_samples,
                        test_samples = EXCLUDED.test_samples,
                        accuracy = EXCLUDED.accuracy,
                        log_loss = EXCLUDED.log_loss,
                        brier_score = EXCLUDED.brier_score,
                        ece = EXCLUDED.ece,
                        is_active = EXCLUDED.is_active,
                        metrics_json = EXCLUDED.metrics_json,
                        trained_at = NOW()
                    """,
                    (
                        m_name, ver, fmt, win, len(train_df), len(test_df),
                        len(FEATURE_COLUMNS_PRE_TOSS), metrics["accuracy"], metrics["logLoss"],
                        metrics["brierScore"], metrics["ece"], is_act,
                        "data/models/match_winner_model.pkl", json.dumps(metrics),
                    ),
                )

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "testSamples": int(len(test_df)),
        "trainSamples": int(len(train_df)),
        "ablationExperiments": ablation_results,
        "windowComparison6": window_results,
        "formatSpecificModels": format_models,
        "learnedEnsemble": ensemble_metrics,
        "confidenceBandCalibration": calibration_bands,
        "activeModel": best_model_name,
    }
    with open(REPORTS_DIR / "task16_experiments_report.json", "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    return report


if __name__ == "__main__":
    print(json.dumps(run_experiments(), indent=2))
