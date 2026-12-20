"""Real-time inference scorer for v17.0-elo-squad-ml using the exact trained match_winner_model.pkl."""
import json
import pickle
import sys
from pathlib import Path
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = REPO_ROOT / "data" / "models" / "match_winner_model.pkl"


def main() -> None:
    raw = sys.stdin.read().strip()
    if not raw:
        print(json.dumps({"error": "Empty stdin"}))
        sys.exit(1)

    payload = json.loads(raw)
    feature_map = payload.get("features", payload)

    with open(MODEL_PATH, "rb") as f:
        bundle = pickle.load(f)

    feature_names = bundle["features"]
    x = np.array([[float(feature_map.get(name, 0.0)) for name in feature_names]], dtype=float)
    x_scaled = bundle["scaler"].transform(x)

    best_name = bundle.get("bestModelName", "xgboost")
    p_xgb = float(bundle["xgboost"].predict_proba(x)[0, 1])
    p_lgb = float(bundle["lightgbm"].predict_proba(x)[0, 1])
    p_lr = float(bundle["logistic_regression"].predict_proba(x_scaled)[0, 1])

    if best_name == "xgboost":
        p_best = p_xgb
    elif best_name == "lightgbm":
        p_best = p_lgb
    elif best_name == "ensemble_lr_xgb_lgbm":
        p_best = 0.35 * p_lr + 0.35 * p_xgb + 0.30 * p_lgb
    else:
        p_best = p_lr

    p1 = round(p_best * 100.0, 1)
    p2 = round(100.0 - p1, 1)

    print(
        json.dumps(
            {
                "modelVersion": bundle["modelVersion"],
                "modelName": best_name,
                "p1": p1,
                "p2": p2,
                "breakdown": {
                    "xgboost": round(p_xgb * 100.0, 1),
                    "lightgbm": round(p_lgb * 100.0, 1),
                    "logistic_regression": round(p_lr * 100.0, 1),
                },
            }
        )
    )


if __name__ == "__main__":
    main()
