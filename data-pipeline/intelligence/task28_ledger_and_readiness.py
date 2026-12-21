"""
Task 28 Phase 1 & 3:
1. Reconciles the Task 27 prediction ledger discrepancy (102 resolved vs 83 prediction_evaluations).
2. Separates strictly PROSPECTIVE pre-match predictions from BACKTEST / POST-MATCH predictions.
3. Measures prediction-readiness coverage across all decided matches (T20 / ODI / Test).
Read-only on localhost:5432.
"""
import json
import os
import time
import numpy as np
import psycopg2
from dotenv import load_dotenv

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_PATH = os.path.join(REPO_ROOT, "data", "reports", "task28_ledger_and_readiness_audit.json")


def normalize_prob(p):
    if p is None:
        return 0.5
    v = float(p)
    return float(np.clip(v / 100.0 if v > 1.0 else v, 1e-6, 1.0 - 1e-6))


def main():
    load_dotenv(os.path.join(REPO_ROOT, "backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    conn = psycopg2.connect(db_url.split("?")[0])
    cur = conn.cursor()

    # 1. Exact baseline counts
    counts = {}
    for k, sql in [
        ("matches_total", "SELECT COUNT(*) FROM matches"),
        ("matches_decided", "SELECT COUNT(*) FROM matches WHERE winner_id IS NOT NULL"),
        ("matches_upcoming", "SELECT COUNT(*) FROM matches WHERE winner_id IS NULL AND match_date >= CURRENT_DATE"),
        ("players", "SELECT COUNT(*) FROM players"),
        ("players_batting_style", "SELECT COUNT(*) FROM players WHERE batting_style IS NOT NULL"),
        ("players_bowling_style", "SELECT COUNT(*) FROM players WHERE bowling_style IS NOT NULL"),
        ("players_role", "SELECT COUNT(*) FROM players WHERE role IS NOT NULL"),
        ("players_dob", "SELECT COUNT(*) FROM players WHERE date_of_birth IS NOT NULL"),
        ("players_country", "SELECT COUNT(*) FROM players WHERE country IS NOT NULL"),
        ("batting_scorecards", "SELECT COUNT(*) FROM batting_scorecards"),
        ("bowling_scorecards", "SELECT COUNT(*) FROM bowling_scorecards"),
        ("match_deliveries_exact", "SELECT COUNT(*) FROM match_deliveries"),
        ("ci_player_profile_facts", "SELECT COUNT(*) FROM ci_player_profile_facts"),
        ("ci_player_profile_facts_distinct_players", "SELECT COUNT(DISTINCT player_id) FROM ci_player_profile_facts"),
        ("ci_batter_bowler_matchups", "SELECT COUNT(*) FROM ci_batter_bowler_matchups"),
        ("provider_entity_maps", "SELECT COUNT(*) FROM provider_entity_maps"),
        ("ci_sources", "SELECT COUNT(*) FROM ci_sources"),
        ("teams_total", "SELECT COUNT(*) FROM teams"),
        ("teams_country", "SELECT COUNT(*) FROM teams WHERE country IS NOT NULL"),
        ("venues_total", "SELECT COUNT(*) FROM venues"),
        ("venues_country", "SELECT COUNT(*) FROM venues WHERE country IS NOT NULL"),
        ("match_predictions", "SELECT COUNT(*) FROM match_predictions"),
        ("prediction_evaluations", "SELECT COUNT(*) FROM prediction_evaluations"),
    ]:
        cur.execute(sql)
        counts[k] = int(cur.fetchone()[0])

    # 2. Reconcile 102 resolved vs 83 prediction_evaluations
    cur.execute("""
        SELECT
          mp.id, mp.match_id, mp.model_version, mp.generated_at,
          m.match_date, m.format, m.team1_id, m.team2_id, m.winner_id,
          mp.predicted_team_id, mp.team_a_win_probability,
          pe.id AS eval_id
        FROM match_predictions mp
        JOIN matches m ON m.id = mp.match_id
        LEFT JOIN prediction_evaluations pe ON pe.prediction_id = mp.id
        ORDER BY mp.id
    """)
    rows = cur.fetchall()

    reconciliation = {
        "totalPredictions": len(rows),
        "hasWinnerAndEvalRow": 0,
        "hasWinnerMissingEvalRow": 0,
        "noWinnerHasEvalRow": 0,
        "duplicateEvalRowsChecked": 0,
        "missingEvalByModel": {},
        "prospective": {"issued": 0, "resolved": 0, "pending": 0, "correct": 0, "incorrect": 0, "y": [], "p": []},
        "backtestOrPostMatch": {"issued": 0, "resolved": 0, "pending": 0, "correct": 0, "incorrect": 0, "y": [], "p": []},
    }
    seen_pred_ids = set()
    for pid, mid, mv, gen_at, m_date, fmt, t1, t2, win_id, pred_tid, pa, eval_id in rows:
        if pid in seen_pred_ids:
            reconciliation["duplicateEvalRowsChecked"] += 1
            continue
        seen_pred_ids.add(pid)

        has_win = (win_id is not None and win_id in (t1, t2))
        has_eval = (eval_id is not None)
        if has_win and has_eval:
            reconciliation["hasWinnerAndEvalRow"] += 1
        elif has_win and not has_eval:
            reconciliation["hasWinnerMissingEvalRow"] += 1
            reconciliation["missingEvalByModel"][mv] = reconciliation["missingEvalByModel"].get(mv, 0) + 1
        elif not has_win and has_eval:
            reconciliation["noWinnerHasEvalRow"] += 1

        is_backtest = "backtest" in (mv or "").lower()
        is_pre_match = bool(gen_at and m_date and gen_at.date() <= m_date)
        bucket = reconciliation["prospective"] if (is_pre_match and not is_backtest) else reconciliation["backtestOrPostMatch"]
        bucket["issued"] += 1

        prob_a = normalize_prob(pa)
        p_tid = pred_tid if pred_tid is not None else (t1 if prob_a >= 0.5 else t2)
        if has_win:
            bucket["resolved"] += 1
            ok = (p_tid == win_id)
            bucket["correct"] += 1 if ok else 0
            bucket["incorrect"] += 0 if ok else 1
            bucket["y"].append(1.0 if win_id == t1 else 0.0)
            bucket["p"].append(prob_a)
        else:
            bucket["pending"] += 1

    def finalize_b(b):
        if b["y"]:
            y = np.array(b["y"])
            p = np.clip(np.array(b["p"]), 1e-6, 1 - 1e-6)
            acc = round(float(b["correct"] / b["resolved"]), 5)
            ll = round(float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p))), 5)
            br = round(float(np.mean((p - y) ** 2)), 5)
        else:
            acc = ll = br = None
        return {
            "issued": b["issued"],
            "resolved": b["resolved"],
            "pending": b["pending"],
            "correct": b["correct"],
            "incorrect": b["incorrect"],
            "accuracy": acc,
            "logLoss": ll,
            "brier": br,
        }

    reconciliation["prospective"] = finalize_b(reconciliation["prospective"])
    reconciliation["backtestOrPostMatch"] = finalize_b(reconciliation["backtestOrPostMatch"])

    # 3. Prediction-readiness coverage across decided matches by format
    cur.execute("""
        SELECT
          UPPER(m.format) AS fmt,
          COUNT(*)::int AS total_decided,
          SUM(CASE WHEN v.country IS NOT NULL THEN 1 ELSE 0 END)::int AS with_venue_country,
          SUM(CASE WHEN t1.country IS NOT NULL AND t2.country IS NOT NULL THEN 1 ELSE 0 END)::int AS with_both_team_countries,
          SUM(CASE WHEN EXISTS (SELECT 1 FROM batting_scorecards bs WHERE bs.match_id = m.id) THEN 1 ELSE 0 END)::int AS with_batting_cards,
          SUM(CASE WHEN EXISTS (SELECT 1 FROM bowling_scorecards bw WHERE bw.match_id = m.id) THEN 1 ELSE 0 END)::int AS with_bowling_cards,
          SUM(CASE WHEN EXISTS (SELECT 1 FROM match_weather mw WHERE mw.match_id = m.id) THEN 1 ELSE 0 END)::int AS with_weather
        FROM matches m
        LEFT JOIN venues v ON v.id = m.venue_id
        LEFT JOIN teams t1 ON t1.id = m.team1_id
        LEFT JOIN teams t2 ON t2.id = m.team2_id
        WHERE m.winner_id IS NOT NULL
        GROUP BY 1 ORDER BY 2 DESC
    """)
    readiness = {}
    for fmt, tot, vc, tc, bc, bwc, wth in cur.fetchall():
        readiness[fmt] = {
            "decidedMatches": tot,
            "venueCountryPct": round(vc * 100.0 / tot, 2) if tot else 0.0,
            "bothTeamCountriesPct": round(tc * 100.0 / tot, 2) if tot else 0.0,
            "battingScorecardsPct": round(bc * 100.0 / tot, 2) if tot else 0.0,
            "bowlingScorecardsPct": round(bwc * 100.0 / tot, 2) if tot else 0.0,
            "weatherPct": round(wth * 100.0 / tot, 2) if tot else 0.0,
        }

    report = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "baselineCounts": counts,
        "predictionLedgerReconciliation": reconciliation,
        "predictionReadinessByFormat": readiness,
    }
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(json.dumps(report, indent=2))
    conn.close()


if __name__ == "__main__":
    main()
