"""Leakage-safe chronological feature engineering for Cricket Match Prediction (v1 & v2)."""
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

FEATURE_COLUMNS_V2 = [
    "t1_elo",
    "t2_elo",
    "elo_diff",
    "elo_win_prob",
    "t1_win_rate_3",
    "t1_win_rate_5",
    "t1_win_rate_10",
    "t2_win_rate_3",
    "t2_win_rate_5",
    "t2_win_rate_10",
    "win_rate_diff_10",
    "t1_avg_runs_10",
    "t2_avg_runs_10",
    "avg_runs_diff_10",
    "t1_avg_conceded_10",
    "t2_avg_conceded_10",
    "t1_net_runs_10",
    "t2_net_runs_10",
    "t1_bat_first_wr",
    "t1_chase_wr",
    "t2_bat_first_wr",
    "t2_chase_wr",
    "h2h_t1_rate_shrunk",
    "h2h_samples",
    "venue_bat_first_win_rate",
    "venue_avg_first_inn",
    "venue_samples",
    "t1_is_home",
    "t2_is_home",
    "t1_squad_bat_strength",
    "t2_squad_bat_strength",
    "t1_squad_bowl_strength",
    "t2_squad_bowl_strength",
    "squad_strength_diff",
    "t1_top3_bat",
    "t2_top3_bat",
    "t1_top3_econ",
    "t2_top3_econ",
    "t1_squad_exp",
    "t2_squad_exp",
    "t1_recent_matches",
    "t2_recent_matches",
    "t1_rest_days",
    "t2_rest_days",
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
              t1.country AS team1_country,
              t2.country AS team2_country,
              v.country AS venue_country,
              i1.total_runs AS inn1_runs,
              i1.batting_team_id AS inn1_bat_team_id,
              i2.total_runs AS inn2_runs,
              i2.batting_team_id AS inn2_bat_team_id
            FROM matches m
            LEFT JOIN teams t1 ON t1.id = m.team1_id
            LEFT JOIN teams t2 ON t2.id = m.team2_id
            LEFT JOIN venues v ON v.id = m.venue_id
            LEFT JOIN match_innings i1 ON i1.match_id = m.id AND i1.innings_number = 1
            LEFT JOIN match_innings i2 ON i2.match_id = m.id AND i2.innings_number = 2
            WHERE m.winner_id IS NOT NULL
              AND m.is_live = false
              AND m.team1_id <> m.team2_id
            ORDER BY m.match_date ASC, m.id ASC
            """
        )
        return [dict(r) for r in cur.fetchall()]


def load_player_match_stats_by_match(conn) -> dict[int, list[tuple[int, int, int, int, int, int]]]:
    """Load (team_id, player_id, runs_scored, wickets_taken, runs_conceded, balls_bowled) grouped by match_id."""
    by_match: dict[int, list[tuple[int, int, int, int, int, int]]] = defaultdict(list)
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT
              match_id,
              team_id,
              player_id,
              COALESCE(runs_scored, 0) AS runs_scored,
              COALESCE(wickets_taken, 0) AS wickets_taken,
              COALESCE(runs_conceded, 0) AS runs_conceded,
              COALESCE(balls_bowled, 0) AS balls_bowled
            FROM player_match_statistics
            """
        )
        for r in cur:
            by_match[r["match_id"]].append(
                (
                    r["team_id"],
                    r["player_id"],
                    int(r["runs_scored"]),
                    int(r["wickets_taken"]),
                    int(r["runs_conceded"]),
                    int(r["balls_bowled"]),
                )
            )
    return by_match


def _normalize_country(val: str | None) -> str:
    return (val or "").strip().lower()


def _elo_k_factor(fmt: str) -> float:
    if "T20" in fmt:
        return 24.0
    if "ODI" in fmt:
        return 28.0
    return 32.0


def build_leakage_free_dataset_v2(
    matches: list[dict[str, Any]],
    pms_by_match: dict[int, list[tuple[int, int, int, int]]] | None = None,
) -> pd.DataFrame:
    """
    Strictly chronological v2 feature builder:
    Computes Elo, form, chasing/bat-first splits, H2H, venue, home advantage,
    rest days, and rolling player squad strength using ONLY matches 0..i-1.
    """
    pms_by_match = pms_by_match or {}

    elo = defaultdict(lambda: 1500.0)  # (team_id, fmt) -> Elo
    team_results = defaultdict(lambda: deque(maxlen=30))
    team_runs_for = defaultdict(lambda: deque(maxlen=15))
    team_runs_against = defaultdict(lambda: deque(maxlen=15))
    team_bf_wl = defaultdict(lambda: [0, 0])     # [wins, total]
    team_ch_wl = defaultdict(lambda: [0, 0])     # [wins, total]
    team_last_date = {}                          # (team_id, fmt) -> date

    h2h_wins = defaultdict(int)
    h2h_total = defaultdict(int)
    venue_first_inn = defaultdict(list)
    venue_bat_first_wins = defaultdict(lambda: [0, 0])

    # Rolling player stats keyed by (player_id, fmt)
    player_runs = defaultdict(lambda: deque(maxlen=15))
    player_wkts = defaultdict(lambda: deque(maxlen=15))
    player_bowl_runs = defaultdict(lambda: deque(maxlen=15))
    player_bowl_balls = defaultdict(lambda: deque(maxlen=15))
    player_matches_cnt = defaultdict(int)

    rows = []
    for m in matches:
        fmt = (m["format"] or "T20").upper()
        if "T20" in fmt:
            fmt_bucket = "T20"
            default_par = 160.0
            default_bat_strength = 18.0
            default_bowl_strength = 0.75
        elif "ODI" in fmt:
            fmt_bucket = "ODI"
            default_par = 255.0
            default_bat_strength = 26.0
            default_bowl_strength = 0.85
        else:
            fmt_bucket = "TEST"
            default_par = 320.0
            default_bat_strength = 32.0
            default_bowl_strength = 1.15

        t1 = m["team1_id"]
        t2 = m["team2_id"]
        vid = m["venue_id"]
        m_date = m["match_date"]

        # 1. Elo
        e1 = elo[(t1, fmt_bucket)]
        e2 = elo[(t2, fmt_bucket)]
        elo_diff = e1 - e2
        elo_prob = 1.0 / (1.0 + 10.0 ** (-elo_diff / 400.0))

        # 2. Form & scoring
        r1 = list(team_results[(t1, fmt_bucket)])
        r2 = list(team_results[(t2, fmt_bucket)])
        t1_wr3 = float(np.mean(r1[-3:])) if r1 else 0.5
        t1_wr5 = float(np.mean(r1[-5:])) if r1 else 0.5
        t1_wr10 = float(np.mean(r1[-10:])) if r1 else 0.5
        t2_wr3 = float(np.mean(r2[-3:])) if r2 else 0.5
        t2_wr5 = float(np.mean(r2[-5:])) if r2 else 0.5
        t2_wr10 = float(np.mean(r2[-10:])) if r2 else 0.5

        rf1 = list(team_runs_for[(t1, fmt_bucket)])
        rf2 = list(team_runs_for[(t2, fmt_bucket)])
        ra1 = list(team_runs_against[(t1, fmt_bucket)])
        ra2 = list(team_runs_against[(t2, fmt_bucket)])
        t1_avg_runs = float(np.mean(rf1[-10:])) if rf1 else default_par
        t2_avg_runs = float(np.mean(rf2[-10:])) if rf2 else default_par
        t1_avg_conc = float(np.mean(ra1[-10:])) if ra1 else default_par
        t2_avg_conc = float(np.mean(ra2[-10:])) if ra2 else default_par

        bf1 = team_bf_wl[(t1, fmt_bucket)]
        ch1 = team_ch_wl[(t1, fmt_bucket)]
        bf2 = team_bf_wl[(t2, fmt_bucket)]
        ch2 = team_ch_wl[(t2, fmt_bucket)]
        t1_bf_wr = (bf1[0] + 1.0) / (bf1[1] + 2.0)
        t1_ch_wr = (ch1[0] + 1.0) / (ch1[1] + 2.0)
        t2_bf_wr = (bf2[0] + 1.0) / (bf2[1] + 2.0)
        t2_ch_wr = (ch2[0] + 1.0) / (ch2[1] + 2.0)

        # 3. H2H
        pair_key = (min(t1, t2), max(t1, t2), fmt_bucket)
        tot_h2h = h2h_total[pair_key]
        w_t1_h2h = h2h_wins[(t1, t2, fmt_bucket)]
        h2h_shrunk = (w_t1_h2h + 1.0) / (tot_h2h + 2.0)

        # 4. Venue & Home
        v_scores = venue_first_inn.get((vid, fmt_bucket), []) if vid else []
        v_bf = venue_bat_first_wins.get((vid, fmt_bucket), [0, 0]) if vid else [0, 0]
        v_bf_rate = (v_bf[0] + 1.0) / (v_bf[1] + 2.0)
        v_avg_1st = float(np.mean(v_scores[-25:])) if v_scores else default_par

        vc = _normalize_country(m.get("venue_country"))
        t1c = _normalize_country(m.get("team1_country"))
        t2c = _normalize_country(m.get("team2_country"))
        t1_home = 1 if vc and t1c and vc == t1c else 0
        t2_home = 1 if vc and t2c and vc == t2c else 0

        # 5. Squad rolling strength from prior player_match_statistics
        p_rows = pms_by_match.get(m["id"], [])
        t1_bat_vals, t1_bowl_vals, t1_econs, t1_exps = [], [], [], []
        t2_bat_vals, t2_bowl_vals, t2_econs, t2_exps = [], [], [], []
        for tid, pid, _runs, _wkts, _rc, _bb in p_rows:
            pr = player_runs.get((pid, fmt_bucket))
            pw = player_wkts.get((pid, fmt_bucket))
            b_val = float(np.mean(pr)) if pr else default_bat_strength
            w_val = float(np.mean(pw)) if pw else default_bowl_strength
            pb_r = sum(player_bowl_runs[(pid, fmt_bucket)])
            pb_b = sum(player_bowl_balls[(pid, fmt_bucket)])
            econ = (pb_r / (pb_b / 6.0)) if pb_b >= 24 else None
            exp = min(player_matches_cnt[(pid, fmt_bucket)], 50)
            if tid == t1:
                t1_bat_vals.append(b_val)
                t1_bowl_vals.append(w_val)
                if econ is not None:
                    t1_econs.append(econ)
                t1_exps.append(exp)
            elif tid == t2:
                t2_bat_vals.append(b_val)
                t2_bowl_vals.append(w_val)
                if econ is not None:
                    t2_econs.append(econ)
                t2_exps.append(exp)

        t1_sq_bat = float(np.mean(t1_bat_vals)) if t1_bat_vals else default_bat_strength
        t2_sq_bat = float(np.mean(t2_bat_vals)) if t2_bat_vals else default_bat_strength
        t1_sq_bowl = float(np.mean(t1_bowl_vals)) if t1_bowl_vals else default_bowl_strength
        t2_sq_bowl = float(np.mean(t2_bowl_vals)) if t2_bowl_vals else default_bowl_strength
        sq_diff = (t1_sq_bat - t2_sq_bat) + 20.0 * (t1_sq_bowl - t2_sq_bowl)

        t1_top3_bat = float(np.mean(sorted(t1_bat_vals, reverse=True)[:3])) if t1_bat_vals else default_bat_strength
        t2_top3_bat = float(np.mean(sorted(t2_bat_vals, reverse=True)[:3])) if t2_bat_vals else default_bat_strength
        t1_top3_econ = float(np.mean(sorted(t1_econs)[:3])) if t1_econs else 8.0
        t2_top3_econ = float(np.mean(sorted(t2_econs)[:3])) if t2_econs else 8.0
        t1_sq_exp = float(np.mean(t1_exps)) if t1_exps else 5.0
        t2_sq_exp = float(np.mean(t2_exps)) if t2_exps else 5.0

        # 6. Rest days
        d1_prev = team_last_date.get((t1, fmt_bucket))
        d2_prev = team_last_date.get((t2, fmt_bucket))
        t1_rest = min(30, max(0, (m_date - d1_prev).days)) if d1_prev and m_date else 14
        t2_rest = min(30, max(0, (m_date - d2_prev).days)) if d2_prev and m_date else 14

        target_t1_win = 1 if m["winner_id"] == t1 else 0

        rows.append(
            {
                "match_id": m["id"],
                "match_date": m_date,
                "format": fmt_bucket,
                "t1_elo": e1,
                "t2_elo": e2,
                "elo_diff": elo_diff,
                "elo_win_prob": elo_prob,
                "t1_win_rate_3": t1_wr3,
                "t1_win_rate_5": t1_wr5,
                "t1_win_rate_10": t1_wr10,
                "t2_win_rate_3": t2_wr3,
                "t2_win_rate_5": t2_wr5,
                "t2_win_rate_10": t2_wr10,
                "win_rate_diff_10": t1_wr10 - t2_wr10,
                "t1_avg_runs_10": t1_avg_runs,
                "t2_avg_runs_10": t2_avg_runs,
                "avg_runs_diff_10": t1_avg_runs - t2_avg_runs,
                "t1_avg_conceded_10": t1_avg_conc,
                "t2_avg_conceded_10": t2_avg_conc,
                "t1_net_runs_10": t1_avg_runs - t1_avg_conc,
                "t2_net_runs_10": t2_avg_runs - t2_avg_conc,
                "t1_bat_first_wr": t1_bf_wr,
                "t1_chase_wr": t1_ch_wr,
                "t2_bat_first_wr": t2_bf_wr,
                "t2_chase_wr": t2_ch_wr,
                "h2h_t1_rate_shrunk": h2h_shrunk,
                "h2h_samples": tot_h2h,
                "venue_bat_first_win_rate": v_bf_rate,
                "venue_avg_first_inn": v_avg_1st,
                "venue_samples": len(v_scores),
                "t1_is_home": t1_home,
                "t2_is_home": t2_home,
                "t1_squad_bat_strength": t1_sq_bat,
                "t2_squad_bat_strength": t2_sq_bat,
                "t1_squad_bowl_strength": t1_sq_bowl,
                "t2_squad_bowl_strength": t2_sq_bowl,
                "squad_strength_diff": sq_diff,
                "t1_top3_bat": t1_top3_bat,
                "t2_top3_bat": t2_top3_bat,
                "t1_top3_econ": t1_top3_econ,
                "t2_top3_econ": t2_top3_econ,
                "t1_squad_exp": t1_sq_exp,
                "t2_squad_exp": t2_sq_exp,
                "t1_recent_matches": len(r1),
                "t2_recent_matches": len(r2),
                "t1_rest_days": t1_rest,
                "t2_rest_days": t2_rest,
                "is_t20": 1 if fmt_bucket == "T20" else 0,
                "is_odi": 1 if fmt_bucket == "ODI" else 0,
                "is_test": 1 if fmt_bucket == "TEST" else 0,
                "target_t1_win": target_t1_win,
                "target_inn1_runs": m["inn1_runs"],
            }
        )

        # ---- Update rolling state AFTER emitting row ----
        k = _elo_k_factor(fmt_bucket)
        elo[(t1, fmt_bucket)] = e1 + k * (target_t1_win - elo_prob)
        elo[(t2, fmt_bucket)] = e2 + k * ((1 - target_t1_win) - (1.0 - elo_prob))

        team_results[(t1, fmt_bucket)].append(target_t1_win)
        team_results[(t2, fmt_bucket)].append(1 - target_t1_win)
        if m_date:
            team_last_date[(t1, fmt_bucket)] = m_date
            team_last_date[(t2, fmt_bucket)] = m_date

        if m["inn1_runs"] is not None and m["inn1_bat_team_id"] is not None:
            bat1 = m["inn1_bat_team_id"]
            bowl1 = t2 if bat1 == t1 else t1
            team_runs_for[(bat1, fmt_bucket)].append(float(m["inn1_runs"]))
            team_runs_against[(bowl1, fmt_bucket)].append(float(m["inn1_runs"]))

            team_bf_wl[(bat1, fmt_bucket)][1] += 1
            team_ch_wl[(bowl1, fmt_bucket)][1] += 1
            if m["winner_id"] == bat1:
                team_bf_wl[(bat1, fmt_bucket)][0] += 1
            elif m["winner_id"] == bowl1:
                team_ch_wl[(bowl1, fmt_bucket)][0] += 1

            if vid:
                venue_first_inn[(vid, fmt_bucket)].append(float(m["inn1_runs"]))
                venue_bat_first_wins[(vid, fmt_bucket)][1] += 1
                if m["winner_id"] == bat1:
                    venue_bat_first_wins[(vid, fmt_bucket)][0] += 1

        if m["inn2_runs"] is not None and m["inn2_bat_team_id"] is not None:
            bat2 = m["inn2_bat_team_id"]
            bowl2 = t2 if bat2 == t1 else t1
            team_runs_for[(bat2, fmt_bucket)].append(float(m["inn2_runs"]))
            team_runs_against[(bowl2, fmt_bucket)].append(float(m["inn2_runs"]))

        h2h_total[pair_key] += 1
        if m["winner_id"] == t1:
            h2h_wins[(t1, t2, fmt_bucket)] += 1
        elif m["winner_id"] == t2:
            h2h_wins[(t2, t1, fmt_bucket)] += 1

        for _tid, pid, runs, wkts, rc, bb in p_rows:
            player_runs[(pid, fmt_bucket)].append(runs)
            player_wkts[(pid, fmt_bucket)].append(wkts)
            player_bowl_runs[(pid, fmt_bucket)].append(rc)
            player_bowl_balls[(pid, fmt_bucket)].append(bb)
            player_matches_cnt[(pid, fmt_bucket)] += 1

    df_out = pd.DataFrame(rows)
    df_out.attrs["final_elos"] = {f"{tid}:{fb}": round(float(val), 2) for (tid, fb), val in elo.items()}
    return df_out


def build_leakage_free_dataset(matches: list[dict[str, Any]]) -> pd.DataFrame:
    """Backwards-compatible wrapper returning v2 dataset."""
    return build_leakage_free_dataset_v2(matches, None)
