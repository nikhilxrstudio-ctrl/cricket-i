"""Parser for official Cricsheet JSON match files."""

import json
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any, Dict, List, Optional


NON_BOWLER_WICKET_KINDS = {
    "run out",
    "retired hurt",
    "retired out",
    "retired not out",
    "obstructing the field",
    "handled the ball",
    "timed out",
}


def normalize_format(match_type: str) -> str:
    """Normalize Cricsheet match_type into standard format buckets."""
    mt = (match_type or "").strip().upper()
    if mt in {"T20", "IT20"}:
        return "T20"
    if mt in {"ODI", "ODM"}:
        return "ODI"
    if mt in {"TEST", "MDM"}:
        return "Test"
    return match_type or "Other"


@dataclass
class ParsedDelivery:
    innings_number: int
    over_number: int
    delivery_number: int
    legal_ball_number: Optional[int]
    is_legal_delivery: bool
    batter_name: str
    non_striker_name: Optional[str]
    bowler_name: str
    runs_batter: int
    runs_extras: int
    runs_total: int
    wide_runs: int
    noball_runs: int
    bye_runs: int
    legbye_runs: int
    penalty_runs: int
    is_wicket: bool
    wicket_kind: Optional[str]
    player_out_name: Optional[str]
    fielder_name: Optional[str]


@dataclass
class ParsedInnings:
    innings_number: int
    batting_team: str
    bowling_team: str
    is_super_over: bool
    declared: bool
    deliveries: List[ParsedDelivery] = field(default_factory=list)


@dataclass
class ParsedMatch:
    external_match_id: str
    raw_archive_path: str
    match_date: date
    end_date: Optional[date]
    match_type: str
    format: str
    gender: str
    overs_limit: Optional[int]
    balls_per_over: int
    competition_name: Optional[str]
    season_label: Optional[str]
    venue_name: Optional[str]
    city: Optional[str]
    team1: str
    team2: str
    toss_winner: Optional[str]
    toss_decision: Optional[str]
    winner: Optional[str]
    result_type: Optional[str]
    win_margin_runs: Optional[int]
    win_margin_wickets: Optional[int]
    player_of_match: Optional[str]
    players_by_team: Dict[str, List[str]]
    registry_people: Dict[str, str]
    innings: List[ParsedInnings]


def parse_cricsheet_file(json_path: Path) -> ParsedMatch:
    """Parse a single Cricsheet JSON file into structured match, innings, and delivery objects."""
    with open(json_path, "r", encoding="utf-8") as f:
        raw: Dict[str, Any] = json.load(f)

    info = raw.get("info", {})
    dates = info.get("dates") or []
    if not dates:
        raise ValueError(f"Missing info.dates in {json_path.name}")

    match_date = date.fromisoformat(dates[0])
    end_date = date.fromisoformat(dates[-1]) if len(dates) > 1 else match_date

    teams = info.get("teams") or []
    if len(teams) != 2:
        raise ValueError(f"Expected 2 teams in {json_path.name}, found {len(teams)}")

    team1, team2 = teams[0], teams[1]
    match_type = info.get("match_type", "Unknown")
    event = info.get("event") or {}
    competition_name = event.get("name")
    season_label = str(info.get("season")) if info.get("season") is not None else None

    toss = info.get("toss") or {}
    outcome = info.get("outcome") or {}
    outcome_by = outcome.get("by") or {}
    pom_list = info.get("player_of_match") or []

    result_type = outcome.get("result")
    if not result_type and outcome.get("winner"):
        result_type = "win"

    registry = (info.get("registry") or {}).get("people") or {}
    players_by_team = info.get("players") or {}

    parsed_innings: List[ParsedInnings] = []
    for idx, inn in enumerate(raw.get("innings") or [], start=1):
        batting_team = inn.get("team")
        bowling_team = team2 if batting_team == team1 else team1
        is_super_over = bool(inn.get("super_over", False))
        declared = bool(inn.get("declared", False))

        deliveries: List[ParsedDelivery] = []
        for over_obj in inn.get("overs") or []:
            over_num = int(over_obj.get("over", 0))
            legal_counter = 0

            for del_idx, d in enumerate(over_obj.get("deliveries") or [], start=1):
                runs = d.get("runs") or {}
                extras = d.get("extras") or {}

                wide_runs = int(extras.get("wides", 0))
                noball_runs = int(extras.get("noballs", 0))
                bye_runs = int(extras.get("byes", 0))
                legbye_runs = int(extras.get("legbyes", 0))
                penalty_runs = int(extras.get("penalty", 0))

                is_legal = (wide_runs == 0) and (noball_runs == 0)
                if is_legal:
                    legal_counter += 1
                    legal_ball_num: Optional[int] = legal_counter
                else:
                    legal_ball_num = None

                wickets = d.get("wickets") or []
                is_wicket = len(wickets) > 0
                wicket_kind = None
                player_out_name = None
                fielder_name = None
                if is_wicket:
                    w0 = wickets[0]
                    wicket_kind = w0.get("kind")
                    player_out_name = w0.get("player_out")
                    fielders = w0.get("fielders") or []
                    if fielders:
                        f0 = fielders[0]
                        fielder_name = f0.get("name") if isinstance(f0, dict) else str(f0)

                deliveries.append(
                    ParsedDelivery(
                        innings_number=idx,
                        over_number=over_num,
                        delivery_number=del_idx,
                        legal_ball_number=legal_ball_num,
                        is_legal_delivery=is_legal,
                        batter_name=d["batter"],
                        non_striker_name=d.get("non_striker"),
                        bowler_name=d["bowler"],
                        runs_batter=int(runs.get("batter", 0)),
                        runs_extras=int(runs.get("extras", 0)),
                        runs_total=int(runs.get("total", 0)),
                        wide_runs=wide_runs,
                        noball_runs=noball_runs,
                        bye_runs=bye_runs,
                        legbye_runs=legbye_runs,
                        penalty_runs=penalty_runs,
                        is_wicket=is_wicket,
                        wicket_kind=wicket_kind,
                        player_out_name=player_out_name,
                        fielder_name=fielder_name,
                    )
                )

        parsed_innings.append(
            ParsedInnings(
                innings_number=idx,
                batting_team=batting_team,
                bowling_team=bowling_team,
                is_super_over=is_super_over,
                declared=declared,
                deliveries=deliveries,
            )
        )

    return ParsedMatch(
        external_match_id=json_path.stem,
        raw_archive_path=str(json_path),
        match_date=match_date,
        end_date=end_date,
        match_type=match_type,
        format=normalize_format(match_type),
        gender=info.get("gender", "male"),
        overs_limit=info.get("overs"),
        balls_per_over=int(info.get("balls_per_over", 6)),
        competition_name=competition_name,
        season_label=season_label,
        venue_name=info.get("venue"),
        city=info.get("city"),
        team1=team1,
        team2=team2,
        toss_winner=toss.get("winner"),
        toss_decision=toss.get("decision"),
        winner=outcome.get("winner"),
        result_type=result_type,
        win_margin_runs=outcome_by.get("runs"),
        win_margin_wickets=outcome_by.get("wickets"),
        player_of_match=pom_list[0] if pom_list else None,
        players_by_team=players_by_team,
        registry_people=registry,
        innings=parsed_innings,
    )
