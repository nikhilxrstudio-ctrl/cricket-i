"""Cricket match & scorecard aggregation helpers."""

from collections import defaultdict
from typing import Any, Dict, List

from parsers.cricsheet_parser import NON_BOWLER_WICKET_KINDS, ParsedInnings


def compute_overs_display(legal_balls: int, balls_per_over: int = 6) -> float:
    """Convert legal ball count to standard cricket overs notation (e.g. 19.4)."""
    completed = legal_balls // balls_per_over
    rem = legal_balls % balls_per_over
    return float(f"{completed}.{rem}")


def summarize_innings(innings: ParsedInnings, balls_per_over: int = 6) -> Dict[str, Any]:
    """Compute innings totals, wickets, legal balls, extras, and run rate from deliveries."""
    total_runs = sum(d.runs_total for d in innings.deliveries)
    total_wickets = sum(1 for d in innings.deliveries if d.is_wicket)
    legal_balls = sum(1 for d in innings.deliveries if d.is_legal_delivery)
    extras_total = sum(d.runs_extras for d in innings.deliveries)
    overs_bowled = compute_overs_display(legal_balls, balls_per_over)
    run_rate = round((total_runs / (legal_balls / balls_per_over)), 2) if legal_balls > 0 else 0.0
    return {
        "innings_number": innings.innings_number,
        "batting_team": innings.batting_team,
        "bowling_team": innings.bowling_team,
        "total_runs": total_runs,
        "total_wickets": total_wickets,
        "legal_balls": legal_balls,
        "extras_total": extras_total,
        "overs_bowled": overs_bowled,
        "run_rate": run_rate,
    }


def compute_over_breakdown(innings: ParsedInnings, balls_per_over: int = 6) -> List[Dict[str, Any]]:
    """Compute over-by-over runs, wickets, extras, boundaries, and dot balls."""
    by_over: Dict[int, Dict[str, Any]] = defaultdict(
        lambda: {
            "runs": 0,
            "wickets": 0,
            "legal_balls": 0,
            "extras": 0,
            "boundaries": 0,
            "dot_balls": 0,
        }
    )
    for d in innings.deliveries:
        ov = by_over[d.over_number]
        ov["runs"] += d.runs_total
        ov["extras"] += d.runs_extras
        if d.is_legal_delivery:
            ov["legal_balls"] += 1
            if d.runs_total == 0:
                ov["dot_balls"] += 1
        if d.runs_batter in (4, 6):
            ov["boundaries"] += 1
        if d.is_wicket:
            ov["wickets"] += 1

    result = []
    cumulative = 0
    for over_num in sorted(by_over.keys()):
        ov = by_over[over_num]
        cumulative += ov["runs"]
        rr = round((ov["runs"] / (ov["legal_balls"] / balls_per_over)), 2) if ov["legal_balls"] > 0 else 0.0
        result.append(
            {
                "over_number": over_num,
                "runs": ov["runs"],
                "cumulative_runs": cumulative,
                "wickets": ov["wickets"],
                "legal_balls": ov["legal_balls"],
                "extras": ov["extras"],
                "boundaries": ov["boundaries"],
                "dot_balls": ov["dot_balls"],
                "run_rate": rr,
            }
        )
    return result


def is_bowler_credited_wicket(wicket_kind: str) -> bool:
    """Return True when the dismissal type credits a wicket to the bowler."""
    return (wicket_kind or "").strip().lower() not in NON_BOWLER_WICKET_KINDS
