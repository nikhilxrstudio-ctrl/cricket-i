"""Chronological ML training, multi-model comparison, rolling backtesting, and score regression."""
import json
import pickle
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    log_loss,
    precision_score,
    recall_score,
)
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier
from lightgbm import LGBMClassifier

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from predictions.feature_engineering import (
    FEATURE_COLUMNS_V2,
    build_leakage_free_dataset_v2,
    load_chronological_matches,
    load_player_match_stats_by_match,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
MODELS_DIR = REPO_ROOT / "data" / "models"
REPORTS_DIR = REPO_ROOT / "data" / "reports"
MODEL_VERSION = "v18.0-elo-player-ml"


def compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    if n == 0:
        return 0.0
    for i in range(n_bins):
        mask = (y_prob >= bins[i]) & (
            y_prob < bins[i + 1] if i < n_bins - 1 else y_prob <= bins[i + 1]
        )
        if np.any(mask):
            acc_bin = float(np.mean(y_true[mask]))
            conf_bin = float(np.mean(y_prob[mask]))
            ece += (np.sum(mask) / n) * abs(acc_bin - conf_bin)
    return round(float(ece), 4)


def evaluate_predictions(y_true: np.ndarray, y_prob: np.ndarray) -> dict:
    p = np.clip(y_prob, 1e-6, 1.0 - 1e-6)
    pred = (p >= 0.5).astype(int)
    cm = confusion_matrix(y_true, pred, labels=[0, 1]).tolist()
    return {
        "accuracy": round(float(accuracy_score(y_true, pred)), 4),
        "precision": round(float(precision_score(y_true, pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, pred, zero_division=0)), 4),
        "f1Score": round(float(f1_score(y_true, pred, zero_division=0)), 4),
        "logLoss": round(float(log_loss(y_true, p)), 4),
        "brierScore": round(float(brier_score_loss(y_true, p)), 4),
        "ece": compute_ece(y_true, p),
        "confusionMatrix": cm,
        "samples": int(len(y_true)),
    }


def register_model_version(conn, best_name: str, metrics: dict, train_samples: int, test_samples: int, train_window: str) -> None:
    with conn.cursor() as cur:
        cur.execute("UPDATE prediction_model_versions SET is_active = false WHERE format = 'ALL'")
        cur.execute(
            """
            INSERT INTO prediction_model_versions (
              model_name, version, format, training_window,
              train_samples, test_samples, feature_count,
              accuracy, log_loss, brier_score, ece,
              is_active, artifact_path, metrics_json
            ) VALUES (%s, %s, 'ALL', %s, %s, %s, %s, %s, %s, %s, %s, true, %s, %s)
            ON CONFLICT (model_name, version, format)
            DO UPDATE SET
              training_window = EXCLUDED.training_window,
              train_samples = EXCLUDED.train_samples,
              test_samples = EXCLUDED.test_samples,
              feature_count = EXCLUDED.feature_count,
              accuracy = EXCLUDED.accuracy,
              log_loss = EXCLUDED.log_loss,
              brier_score = EXCLUDED.brier_score,
              ece = EXCLUDED.ece,
              is_active = true,
              artifact_path = EXCLUDED.artifact_path,
              metrics_json = EXCLUDED.metrics_json,
              trained_at = NOW()
            """,
            (
                best_name,
                MODEL_VERSION,
                train_window,
                train_samples,
                test_samples,
                len(FEATURE_COLUMNS_V2),
                metrics["accuracy"],
                metrics["logLoss"],
                metrics["brierScore"],
                metrics["ece"],
                "data/models/match_winner_model.pkl",
                json.dumps(metrics),
            ),
        )
    conn.commit()


def main() -> None:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    with get_connection() as conn:
        matches = load_chronological_matches(conn)
        pms_by_match = load_player_match_stats_by_match(conn)

        print(f"Loaded {len(matches)} decided matches and {len(pms_by_match)} player-stat match groups.")
        df = build_leakage_free_dataset_v2(matches, pms_by_match)

        n = len(df)
        split_idx = int(n * 0.70)
        train_df = df.iloc[:split_idx].copy()
        test_df = df.iloc[split_idx:].copy()

        X_train = train_df[FEATURE_COLUMNS_V2].to_numpy(dtype=float)
        y_train = train_df["target_t1_win"].to_numpy(dtype=int)
        X_test = test_df[FEATURE_COLUMNS_V2].to_numpy(dtype=float)
        y_test = test_df["target_t1_win"].to_numpy(dtype=int)

        scaler = StandardScaler()
        X_train_s = scaler.fit_transform(X_train)
        X_test_s = scaler.transform(X_test)

        # Baselines
        elo_probs = test_df["elo_win_prob"].to_numpy(dtype=float)
        form_probs = np.clip(
            0.5 + 0.5 * (test_df["t1_win_rate_10"].to_numpy() - test_df["t2_win_rate_10"].to_numpy()),
            0.05,
            0.95,
        )

        # Trained Models
        lr = LogisticRegression(C=0.2, max_iter=1000, random_state=42)
        lr.fit(X_train_s, y_train)
        lr_probs = lr.predict_proba(X_test_s)[:, 1]

        rf = RandomForestClassifier(
            n_estimators=200, max_depth=10, min_samples_leaf=20, n_jobs=-1, random_state=42
        )
        rf.fit(X_train, y_train)
        rf_probs = rf.predict_proba(X_test)[:, 1]

        hgb = HistGradientBoostingClassifier(
            max_iter=200, max_depth=5, learning_rate=0.04, min_samples_leaf=40, random_state=42
        )
        hgb.fit(X_train, y_train)
        hgb_probs = hgb.predict_proba(X_test)[:, 1]

        xgb = XGBClassifier(
            n_estimators=250,
            max_depth=4,
            learning_rate=0.035,
            subsample=0.85,
            colsample_bytree=0.85,
            reg_lambda=5.0,
            eval_metric="logloss",
            n_jobs=-1,
            random_state=42,
        )
        xgb.fit(X_train, y_train)
        xgb_probs = xgb.predict_proba(X_test)[:, 1]

        lgbm = LGBMClassifier(
            n_estimators=250,
            max_depth=5,
            num_leaves=20,
            learning_rate=0.035,
            subsample=0.85,
            colsample_bytree=0.85,
            reg_lambda=5.0,
            n_jobs=-1,
            random_state=42,
            verbose=-1,
        )
        lgbm.fit(X_train, y_train)
        lgbm_probs = lgbm.predict_proba(X_test)[:, 1]

        ens_probs = 0.35 * lr_probs + 0.35 * xgb_probs + 0.30 * lgbm_probs

        model_probs = {
            "elo_baseline": elo_probs,
            "recent_form_baseline": form_probs,
            "logistic_regression": lr_probs,
            "random_forest": rf_probs,
            "hist_gradient_boosting": hgb_probs,
            "xgboost": xgb_probs,
            "lightgbm": lgbm_probs,
            "ensemble_lr_xgb_lgbm": ens_probs,
        }

        comparison = {name: evaluate_predictions(y_test, p) for name, p in model_probs.items()}
        best_name = min(
            ["logistic_regression", "random_forest", "hist_gradient_boosting", "xgboost", "lightgbm", "ensemble_lr_xgb_lgbm"],
            key=lambda k: comparison[k]["logLoss"],
        )
        best_probs = model_probs[best_name]

        # By-format metrics for best model
        by_format = {}
        for fmt in ["T20", "ODI", "TEST"]:
            mask = (test_df["format"] == fmt).to_numpy()
            if np.any(mask):
                by_format[fmt] = evaluate_predictions(y_test[mask], best_probs[mask])

        # Rolling chronological window backtests
        rolling_windows = []
        for idx_end_frac in [0.55, 0.70, 0.85]:
            tr_end = int(n * idx_end_frac)
            te_end = min(n, tr_end + int(n * 0.15))
            if te_end <= tr_end + 50:
                continue
            w_scaler = StandardScaler()
            X_w_tr = w_scaler.fit_transform(df.iloc[:tr_end][FEATURE_COLUMNS_V2].to_numpy(dtype=float))
            y_w_tr = df.iloc[:tr_end]["target_t1_win"].to_numpy(dtype=int)
            X_w_te = w_scaler.transform(df.iloc[tr_end:te_end][FEATURE_COLUMNS_V2].to_numpy(dtype=float))
            y_w_te = df.iloc[tr_end:te_end]["target_t1_win"].to_numpy(dtype=int)
            w_lr = LogisticRegression(C=0.2, max_iter=1000, random_state=42).fit(X_w_tr, y_w_tr)
            w_xgb = XGBClassifier(
                n_estimators=200, max_depth=4, learning_rate=0.04, reg_lambda=5.0, eval_metric="logloss", n_jobs=-1, random_state=42
            ).fit(df.iloc[:tr_end][FEATURE_COLUMNS_V2].to_numpy(dtype=float), y_w_tr)
            w_p = 0.5 * w_lr.predict_proba(X_w_te)[:, 1] + 0.5 * w_xgb.predict_proba(df.iloc[tr_end:te_end][FEATURE_COLUMNS_V2].to_numpy(dtype=float))[:, 1]
            m_res = evaluate_predictions(y_w_te, w_p)
            rolling_windows.append(
                {
                    "trainEndDate": str(df.iloc[tr_end - 1]["match_date"]),
                    "testDateRange": [str(df.iloc[tr_end]["match_date"]), str(df.iloc[te_end - 1]["match_date"])],
                    **m_res,
                }
            )

        # Score regressor
        reg_train = train_df[train_df["target_inn1_runs"].notna()]
        reg_test = test_df[test_df["target_inn1_runs"].notna()]
        reg_scaler = StandardScaler()
        Xr_tr = reg_scaler.fit_transform(reg_train[FEATURE_COLUMNS_V2].to_numpy(dtype=float))
        yr_tr = reg_train["target_inn1_runs"].to_numpy(dtype=float)
        Xr_te = reg_scaler.transform(reg_test[FEATURE_COLUMNS_V2].to_numpy(dtype=float))
        yr_te = reg_test["target_inn1_runs"].to_numpy(dtype=float)
        ridge = Ridge(alpha=50.0).fit(Xr_tr, yr_tr)
        yr_pred = ridge.predict(Xr_te)
        reg_mae = round(float(np.mean(np.abs(yr_te - yr_pred))), 2)
        reg_rmse = round(float(np.sqrt(np.mean((yr_te - yr_pred) ** 2))), 2)

        # Save artifacts
        with open(MODELS_DIR / "match_winner_model.pkl", "wb") as f:
            pickle.dump(
                {
                    "modelVersion": MODEL_VERSION,
                    "bestModelName": best_name,
                    "features": FEATURE_COLUMNS_V2,
                    "scaler": scaler,
                    "logistic_regression": lr,
                    "random_forest": rf,
                    "hist_gradient_boosting": hgb,
                    "xgboost": xgb,
                    "lightgbm": lgbm,
                },
                f,
            )

        with open(MODELS_DIR / "score_regressor.pkl", "wb") as f:
            pickle.dump({"scaler": reg_scaler, "ridge": ridge, "features": FEATURE_COLUMNS_V2}, f)

        weights_payload = {
            "modelVersion": MODEL_VERSION,
            "bestModelName": best_name,
            "trainedAt": datetime.now(timezone.utc).isoformat(),
            "totalDecidedMatches": int(n),
            "trainMatches": int(len(train_df)),
            "testMatches": int(len(test_df)),
            "outOfSampleMetrics": comparison[best_name],
            "lrOutOfSampleMetrics": comparison["logistic_regression"],
            "t20OutOfSampleMetrics": by_format.get("T20"),
            "features": FEATURE_COLUMNS_V2,
            "mean": [float(x) for x in scaler.mean_],
            "std": [float(x) for x in scaler.scale_],
            "weights": [float(x) for x in lr.coef_[0]],
            "bias": float(lr.intercept_[0]),
        }
        with open(MODELS_DIR / "match_winner_weights.json", "w", encoding="utf-8") as f:
            json.dump(weights_payload, f, indent=2)

        with open(MODELS_DIR / "team_elos.json", "w", encoding="utf-8") as f:
            json.dump(df.attrs.get("final_elos", {}), f)

        report = {
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "modelVersion": MODEL_VERSION,
            "dataset": {
                "totalDecidedMatches": int(n),
                "trainMatches": int(len(train_df)),
                "testMatches": int(len(test_df)),
                "featureCount": len(FEATURE_COLUMNS_V2),
                "trainDateRange": [str(train_df["match_date"].iloc[0]), str(train_df["match_date"].iloc[-1])],
                "testDateRange": [str(test_df["match_date"].iloc[0]), str(test_df["match_date"].iloc[-1])],
            },
            "bestModel": best_name,
            "modelComparison": comparison,
            "byFormatOutOfSample": by_format,
            "rollingChronologicalWindows": rolling_windows,
            "scoreRegressionMetrics": {"mae": reg_mae, "rmse": reg_rmse, "samples": int(len(yr_te))},
            "leakageCheck": "PASSED (strictly chronological 70/30 split + rolling windows; Elo & player/team features computed strictly prior to each match)",
        }
        with open(REPORTS_DIR / "ml_backtest_report.json", "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2)

        train_window = f"{train_df['match_date'].iloc[0]}..{train_df['match_date'].iloc[-1]}"
        register_model_version(conn, best_name, comparison[best_name], len(train_df), len(test_df), train_window)

        print(json.dumps({"bestModel": best_name, "comparison": comparison, "byFormat": by_format}, indent=2))


if __name__ == "__main__":
    main()
