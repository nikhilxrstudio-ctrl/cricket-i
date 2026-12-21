"""
Task 29: Idempotent repair of the 19 missing `prediction_evaluations` rows for resolved
prospective predictions in localhost:5432. NEVER modifies original `match_predictions`.
"""
import math
import os
import psycopg2
from dotenv import load_dotenv

load_dotenv(os.path.join("backend", ".env"))
db_url = os.environ.get("DATABASE_URL", "")
assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

conn = psycopg2.connect(db_url.split("?")[0])
cur = conn.cursor()

cur.execute("""
    SELECT
      mp.id, mp.match_id, mp.model_version, mp.prediction_stage,
      mp.predicted_team_id, mp.team_a_win_probability,
      m.format, m.team1_id, m.team2_id, m.winner_id, m.result_type
    FROM match_predictions mp
    JOIN matches m ON m.id = mp.match_id
    LEFT JOIN prediction_evaluations pe ON pe.prediction_id = mp.id
    WHERE pe.id IS NULL
      AND m.winner_id IS NOT NULL
      AND m.winner_id IN (m.team1_id, m.team2_id)
    ORDER BY mp.id
""")
missing = cur.fetchall()
print(f"Found {len(missing)} resolved predictions missing evaluation rows.")

inserted = 0
for pid, mid, mv, stage, pred_tid, pa, fmt, t1_id, t2_id, win_id, res_type in missing:
    prob_a = float(pa) / 100.0 if (pa is not None and float(pa) > 1.0) else float(pa if pa is not None else 0.5)
    prob_a = max(1e-6, min(1.0 - 1e-6, prob_a))
    if pred_tid is None:
        pred_tid = t1_id if prob_a >= 0.5 else t2_id

    y = 1.0 if win_id == t1_id else 0.0
    correct = (pred_tid == win_id)
    ll = -(y * math.log(prob_a) + (1.0 - y) * math.log(1.0 - prob_a))
    brier = (prob_a - y) ** 2
    actual_res = f"winner_id={win_id} ({res_type or 'completed'})"

    cur.execute(
        """
        INSERT INTO prediction_evaluations (
          prediction_id, match_id, format, prediction_stage,
          actual_winner_id, actual_result, correct_outcome, baseline_correct,
          log_loss, baseline_log_loss, brier_score, baseline_brier,
          evaluation_status, evaluated_at
        ) VALUES (%s,%s,%s,%s,%s,%s,%s,false,%s,0.693,%s,0.25,'evaluated',NOW())
        ON CONFLICT (prediction_id) DO NOTHING
        """,
        (pid, mid, fmt or "Unknown", stage or "early", win_id, actual_res, correct, round(ll, 5), round(brier, 5)),
    )
    if cur.rowcount > 0:
        inserted += 1

conn.commit()

cur.execute("SELECT COUNT(*) FROM prediction_evaluations")
total_eval = cur.fetchone()[0]
cur.execute("""
    SELECT COUNT(*)
    FROM match_predictions mp
    JOIN matches m ON m.id = mp.match_id
    LEFT JOIN prediction_evaluations pe ON pe.prediction_id = mp.id
    WHERE pe.id IS NULL AND m.winner_id IS NOT NULL AND m.winner_id IN (m.team1_id, m.team2_id)
""")
still_missing = cur.fetchone()[0]
cur.execute("SELECT COUNT(*) - COUNT(DISTINCT prediction_id) FROM prediction_evaluations")
dups = cur.fetchone()[0]

print(f"REPAIR COMPLETE: inserted={inserted}, total_prediction_evaluations={total_eval}, still_missing={still_missing}, duplicates={dups}")
conn.close()
