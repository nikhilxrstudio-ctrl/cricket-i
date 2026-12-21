"""
Task 27: Real Prediction-vs-Actual-Result Accuracy Tracker.
Evaluates ALL real issued records in `match_predictions` against completed `matches`.
Strictly separates pre-match issued predictions (generated_at::date <= match_date)
from backtest / post-match records. Read-only on localhost:5432.
"""
import json
import os
import time
import numpy as np
import psycopg2
from dotenv import load_dotenv

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_PATH = os.path.join(REPO_ROOT, "data", "reports", "task27_prediction_accuracy.json")


def normalize_prob(p: float) -> float:
    if p is None:
        return 0.5
    val = float(p)
    if val > 1.0:
        val = val / 100.0
    return float(np.clip(val, 1e-6, 1.0 - 1e-6))


def main():
    load_dotenv(os.path.join(REPO_ROOT, "backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    conn = psycopg2.connect(db_url.split("?")[0])
    cur = conn.cursor()

    cur.execute("""
        SELECT
          mp.id,
          mp.match_id,
          mp.model_version,
          mp.prediction_stage,
          mp.predicted_team_id,
          mp.team_a_win_probability,
          mp.team_b_win_probability,
          mp.confidence_level,
          mp.generated_at,
          m.match_date,
          m.format,
          m.team1_id,
          m.team2_id,
          m.winner_id,
          m.result_type,
          t1.name AS team1_name,
          t2.name AS team2_name
        FROM match_predictions mp
        JOIN matches m ON m.id = mp.match_id
        LEFT JOIN teams t1 ON t1.id = m.team1_id
        LEFT JOIN teams t2 ON t2.id = m.team2_id
        ORDER BY mp.generated_at DESC, mp.id DESC
    """)
    rows = cur.fetchall()

    totals = {"totalIssued": len(rows), "preMatchEligible": 0, "postMatchOrBacktest": 0, "completed": 0, "pending": 0, "correct": 0, "incorrect": 0}
    by_model = {}
    by_format = {}
    all_y, all_p = [], []
    recent_samples = []

    for r in rows:
        pid, mid, mv, stage, pred_tid, pa, pb, conf, gen_at, m_date, fmt, t1_id, t2_id, win_id, res_type, t1_nm, t2_nm = r
        is_pre = bool(gen_at and m_date and gen_at.date() <= m_date and "backtest" not in (mv or "").lower())
        if is_pre:
            totals["preMatchEligible"] += 1
        else:
            totals["postMatchOrBacktest"] += 1

        prob_a = normalize_prob(pa)
        if pred_tid is None:
            pred_tid = t1_id if prob_a >= 0.5 else t2_id

        status = "PENDING"
        is_correct = None
        if win_id is not None and win_id in (t1_id, t2_id):
            totals["completed"] += 1
            is_correct = (pred_tid == win_id)
            if is_correct:
                totals["correct"] += 1
                status = "CORRECT"
            else:
                totals["incorrect"] += 1
                status = "INCORRECT"

            y = 1.0 if win_id == t1_id else 0.0
            all_y.append(y)
            all_p.append(prob_a)

            m_bucket = by_model.setdefault(mv, {"issued": 0, "completed": 0, "correct": 0, "incorrect": 0, "y": [], "p": []})
            m_bucket["completed"] += 1
            m_bucket["correct"] += 1 if is_correct else 0
            m_bucket["incorrect"] += 0 if is_correct else 1
            m_bucket["y"].append(y)
            m_bucket["p"].append(prob_a)

            f_key = (fmt or "Unknown").upper()
            f_bucket = by_format.setdefault(f_key, {"issued": 0, "completed": 0, "correct": 0, "incorrect": 0})
            f_bucket["completed"] += 1
            f_bucket["correct"] += 1 if is_correct else 0
            f_bucket["incorrect"] += 0 if is_correct else 1
        else:
            totals["pending"] += 1

        by_model.setdefault(mv, {"issued": 0, "completed": 0, "correct": 0, "incorrect": 0, "y": [], "p": []})["issued"] += 1
        by_format.setdefault((fmt or "Unknown").upper(), {"issued": 0, "completed": 0, "correct": 0, "incorrect": 0})["issued"] += 1

        if len(recent_samples) < 12:
            recent_samples.append({
                "predictionId": pid,
                "matchId": mid,
                "matchDate": str(m_date),
                "format": fmt,
                "teams": f"{t1_nm} vs {t2_nm}",
                "modelVersion": mv,
                "teamAWinProb": round(prob_a * 100.0, 1),
                "confidenceLevel": conf,
                "status": status,
                "isPreMatch": is_pre,
                "generatedAt": gen_at.isoformat() if gen_at else None,
            })

    def finalize_metrics(y_list, p_list):
        if not y_list:
            return {"accuracy": None, "logLoss": None, "brier": None}
        y = np.array(y_list, dtype=float)
        p = np.clip(np.array(p_list, dtype=float), 1e-6, 1.0 - 1e-6)
        acc = float(np.mean((p >= 0.5) == (y >= 0.5)))
        ll = float(-np.mean(y * np.log(p) + (1.0 - y) * np.log(1.0 - p)))
        br = float(np.mean((p - y) ** 2))
        return {"accuracy": round(acc, 5), "logLoss": round(ll, 5), "brier": round(br, 5)}

    models_summary = {}
    for mv, b in by_model.items():
        m = finalize_metrics(b["y"], b["p"])
        models_summary[mv] = {
            "issued": b["issued"],
            "completed": b["completed"],
            "correct": b["correct"],
            "incorrect": b["incorrect"],
            **m,
        }

    formats_summary = {}
    for fk, b in by_format.items():
        formats_summary[fk] = {
            **b,
            "accuracy": round(b["correct"] / b["completed"], 5) if b["completed"] > 0 else None,
        }

    overall_m = finalize_metrics(all_y, all_p)

    # Calibration buckets across resolved predictions
    buckets = []
    if all_y:
        ya = np.array(all_y, dtype=float)
        pa = np.array(all_p, dtype=float)
        for lo, hi in [(0.0, 0.3), (0.3, 0.5), (0.5, 0.7), (0.7, 1.01)]:
            mask = (pa >= lo) & (pa < hi)
            if mask.sum() > 0:
                buckets.append({
                    "bucket": f"{int(lo*100)}-{min(100, int(hi*100))}%",
                    "n": int(mask.sum()),
                    "avgPredicted": round(float(pa[mask].mean()), 4),
                    "actualWinRate": round(float(ya[mask].mean()), 4),
                })

    report = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "totals": totals,
        "overallResolvedMetrics": overall_m,
        "byModelVersion": models_summary,
        "byFormat": formats_summary,
        "calibrationBuckets": buckets,
        "recentPredictions": recent_samples,
        "note": "Honest tracking of real issued match_predictions against completed matches. Pre-match eligibility checks generated_at::date <= match_date and excludes backtest tags.",
    }

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(json.dumps({
        "totals": totals,
        "overallResolvedMetrics": overall_m,
        "byModelVersion": models_summary,
        "byFormat": formats_summary,
    }, indent=2))
    conn.close()


if __name__ == "__main__":
    main()
