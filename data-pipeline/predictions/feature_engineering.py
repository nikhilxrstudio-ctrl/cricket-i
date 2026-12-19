"""Leakage-safe chronological feature engineering for Cricket Match Prediction (Task 15)."""
from collections import defaultdict, deque
from typing import Any
import numpy as np
import pandas as pd


FEATURE_COLUMNS_PRE_TOSS = [
    "t1_win_rate_5",
    "t1_win_rate_10",
    "t2_win_rate_5",
    "t2_win_rate_10",
    "win_rate_diff_10",
    "t1_avg_runs_10",
    "t2_avg_runs_10",
    "avg_runs_diff_10",
    "t1_avg_conceded_10",
    "t2_avg_conceded_10",
    "h2h_t1_rate_shrunk",
    "h2h_samples",
    "venue_bat_first_win_rate",
    "venue_avg_first_inn",
    "venue_samples",
    "t1_recent_matches",
    "t2_recent_matches",
    "is_t20",
    "is_odi",
    "is_test",
]


def load_chronological_matches(conn) -> list[dict[str, Any]]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT
              m.id,
              m.match_date,
              m.format,
              m.venue_id,
              m.team1_id,
              m.team2_id,
              m.toss_winner_id,
              m.toss_decision,
              m.winner_id,
              m.result_type,
              i1.total_runs AS inn1_runs,
              i1.batting_team_id AS inn1_bat_team_id,
              i2.total_runs AS inn2_runs,
              i2.batting_team_id AS inn2_bat_team_id
            FROM matches m
            LEFT JOIN match_innings i1 ON i1.match_id = m.id AND i1.innings_number = 1
            LEFT JOIN match_innings i2 ON i2.match_id = m.id AND i2.innings_number = 2
            WHERE m.winner_id IS NOT NULL
              AND m.is_live = false
              AND m.team1_id <> m.team2_id
            ORDER BY m.match_date ASC, m.id ASC
            """
        )
        return [dict(r) for r in cur.fetchall()]


def build_leakage_free_dataset(matches: list[dict[str, Any]]) -> pd.DataFrame:
    """
    Iterate strictly chronologically. For match i, compute features ONLY from matches 0..i-1.
    Update rolling state ONLY AFTER match i's feature row is emitted.
    """
    # State keyed by (team_id, format)
    team_results = defaultdict(lambda: deque(maxlen=30))
    team_runs_for = defaultdict(lambda: deque(maxlen=15))
    team_runs_against = defaultdict(lambda: deque(maxlen=15))
    h2h_wins = defaultdict(int)     # (tA, tB, fmt) -> wins for tA
    h2h_total = defaultdict(int)    # (min_t, max_t, fmt) -> total decided
    venue_first_inn = defaultdict(list)  # (venue_id, fmt) -> list of inn1_runs
    venue_bat_first_wins = defaultdict(lambda: [0, 0])  # [wins, total]

    rows = []
    for m in matches:
        fmt = (m["format"] or "T20").upper()
        t1 = m["team1_id"]
        t2 = m["team2_id"]
        vid = m["venue_id"]

        # 1. Extract strictly prior features BEFORE touching state
        r1 = list(team_results[(t1, fmt)])
        r2 = list(team_results[(t2, fmt)])
        t1_wr5 = float(np.mean(r1[-5:])) if r1 else 0.5
        t1_wr10 = float(np.mean(r1[-10:])) if r1 else 0.5
        t2_wr5 = float(np.mean(r2[-5:])) if r2 else 0.5
        t2_wr10 = float(np.mean(r2[-10:])) if r2 else 0.5

        rf1 = list(team_runs_for[(t1, fmt)])
        rf2 = list(team_runs_for[(t2, fmt)])
        ra1 = list(team_runs_against[(t1, fmt)])
        ra2 = list(team_runs_against[(t2, fmt)])
        default_par = 160.0 if "T20" in fmt else (255.0 if "ODI" in fmt else 320.0)
        t1_avg_runs = float(np.mean(rf1[-10:])) if rf1 else default_par
        t2_avg_runs = float(np.mean(rf2[-10:])) if rf2 else default_par
        t1_avg_conc = float(np.mean(ra1[-10:])) if ra1 else default_par
        t2_avg_conc = float(np.mean(ra2[-10:])) if ra2 else default_par

        pair_key = (min(t1, t2), max(t1, t2), fmt)
        tot_h2h = h2h_total[pair_key]
        w_t1_h2h = h2h_wins[(t1, t2, fmt)]
        h2h_shrunk = (w_t1_h2h + 1.0) / (tot_h2h + 2.0)

        v_scores = venue_first_inn.get((vid, fmt), []) if vid else []
        v_bf = venue_bat_first_wins.get((vid, fmt), [0, 0]) if vid else [0, 0]
        v_bf_rate = (v_bf[0] + 1.0) / (v_bf[1] + 2.0)
        v_avg_1st = float(np.mean(v_scores[-25:])) if v_scores else default_par

        target_t1_win = 1 if m["winner_id"] == t1 else 0

        rows.append(
            {
                "match_id": m["id"],
                "match_date": m["match_date"],
                "format": fmt,
                "t1_win_rate_5": t1_wr5,
                "t1_win_rate_10": t1_wr10,
                "t2_win_rate_5": t2_wr5,
                "t2_win_rate_10": t2_wr10,
                "win_rate_diff_10": t1_wr10 - t2_wr10,
                "t1_avg_runs_10": t1_avg_runs,
                "t2_avg_runs_10": t2_avg_runs,
                "avg_runs_diff_10": t1_avg_runs - t2_avg_runs,
                "t1_avg_conceded_10": t1_avg_conc,
                "t2_avg_conceded_10": t2_avg_conc,
                "h2h_t1_rate_shrunk": h2h_shrunk,
                "h2h_samples": tot_h2h,
                "venue_bat_first_win_rate": v_bf_rate,
                "venue_avg_first_inn": v_avg_1st,
                "venue_samples": len(v_scores),
                "t1_recent_matches": len(r1),
                "t2_recent_matches": len(r2),
                "is_t20": 1 if "T20" in fmt else 0,
                "is_odi": 1 if "ODI" in fmt else 0,
                "is_test": 1 if "TEST" in fmt else 0,
                "target_t1_win": target_t1_win,
                "target_inn1_runs": m["inn1_runs"],
            }
        )

        # 2. Update rolling state AFTER emitting the row (strictly leakage-free)
        team_results[(t1, fmt)].append(1 if m["winner_id"] == t1 else 0)
        team_results[(t2, fmt)].append(1 if m["winner_id"] == t2 else 0)

        if m["inn1_runs"] is not None and m["inn1_bat_team_id"] is not None:
            bat1 = m["inn1_bat_team_id"]
            bowl1 = t2 if bat1 == t1 else t1
            team_runs_for[(bat1, fmt)].append(float(m["inn1_runs"]))
            team_runs_against[(bowl1, fmt)].append(float(m["inn1_runs"]))
            if vid:
                venue_first_inn[(vid, fmt)].append(float(m["inn1_runs"]))
                venue_bat_first_wins[(vid, fmt)][1] += 1
                if m["winner_id"] == bat1:
                    venue_bat_first_wins[(vid, fmt)][0] += 1

        if m["inn2_runs"] is not None and m["inn2_bat_team_id"] is not None:
            bat2 = m["inn2_bat_team_id"]
            bowl2 = t2 if bat2 == t1 else t1
            team_runs_for[(bat2, fmt)].append(float(m["inn2_runs"]))
            team_runs_against[(bowl2, fmt)].append(float(m["inn2_runs"]))

        h2h_total[pair_key] += 1
        if m["winner_id"] == t1:
            h2h_wins[(t1, t2, fmt)] += 1
        elif m["winner_id"] == t2:
            h2h_wins[(t2, t1, fmt)] += 1

    return pd.DataFrame(rows)
