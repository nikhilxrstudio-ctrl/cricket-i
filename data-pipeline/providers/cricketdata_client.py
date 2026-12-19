import os
import time
from datetime import datetime, timezone
from typing import Any, Optional
import requests


def normalize_format(match_type: Optional[str]) -> str:
    raw = (match_type or "").strip().upper()
    if raw in ("T20", "IT20", "T20I"):
        return "T20"
    if raw in ("ODI", "ODM"):
        return "ODI"
    if raw in ("TEST", "MDM"):
        return "TEST"
    return raw or "T20"


def map_lifecycle_status(status_text: str, match_started: bool, match_ended: bool) -> str:
    st = (status_text or "").lower()
    if "abandon" in st:
        return "ABANDONED"
    if "no result" in st:
        return "NO_RESULT"
    if "postponed" in st:
        return "POSTPONED"
    if "cancelled" in st or "canceled" in st:
        return "CANCELLED"
    if match_ended or "won by" in st or "match tied" in st or "draw" in st:
        return "COMPLETED_PENDING_DETAILS"
    if "innings break" in st or "lunch" in st or "tea" in st or "stumps" in st:
        return "INNINGS_BREAK"
    if match_started:
        return "LIVE"
    if "elected to" in st or "toss" in st:
        return "TOSS_COMPLETED"
    return "SCHEDULED"


def parse_overs_to_legal_balls(overs: float, balls_per_over: int = 6) -> int:
    if overs is None or overs < 0:
        return 0
    whole = int(overs)
    frac = int(round((overs - whole) * 10))
    frac = max(0, min(balls_per_over - 1, frac))
    return whole * balls_per_over + frac


def normalize_cricketdata_match(raw: dict[str, Any]) -> dict[str, Any]:
    teams = raw.get("teams") or []
    t1_name = str(teams[0] if len(teams) > 0 else raw.get("team1") or "Team 1")
    t2_name = str(teams[1] if len(teams) > 1 else raw.get("team2") or "Team 2")
    team_info = raw.get("teamInfo") or []
    t1_info = next((ti for ti in team_info if ti.get("name") == t1_name), team_info[0] if len(team_info) > 0 else {})
    t2_info = next((ti for ti in team_info if ti.get("name") == t2_name), team_info[1] if len(team_info) > 1 else {})

    match_started = bool(raw.get("matchStarted"))
    match_ended = bool(raw.get("matchEnded"))
    status_text = str(raw.get("status") or ("LIVE" if match_started and not match_ended else "SCHEDULED"))
    fmt = normalize_format(raw.get("matchType"))

    dt_str = raw.get("dateTimeGMT") or raw.get("date")
    try:
        start_dt = datetime.fromisoformat(str(dt_str).replace("Z", "+00:00")) if dt_str else datetime.now(timezone.utc)
    except ValueError:
        start_dt = datetime.now(timezone.utc)

    score_arr = raw.get("score") or []
    innings = []
    for idx, s in enumerate(score_arr):
        inn_label = str(s.get("inning") or "")
        bat_team = t2_name if t2_name.lower() in inn_label.lower() else t1_name
        overs_val = float(s.get("o") or 0)
        innings.append(
            {
                "inningsNumber": idx + 1,
                "battingTeamName": bat_team,
                "runs": int(s.get("r") or 0),
                "wickets": int(s.get("w") or 0),
                "overs": overs_val,
                "legalBalls": parse_overs_to_legal_balls(overs_val, 6),
            }
        )

    return {
        "externalMatchId": str(raw.get("id")),
        "name": str(raw.get("name") or f"{t1_name} vs {t2_name}"),
        "format": fmt,
        "venueName": str(raw.get("venue")) if raw.get("venue") else None,
        "startDatetime": start_dt,
        "statusText": status_text,
        "matchStarted": match_started,
        "matchEnded": match_ended,
        "isLive": match_started and not match_ended,
        "lifecycleStatus": map_lifecycle_status(status_text, match_started, match_ended),
        "matchWinner": str(raw.get("matchWinner")) if raw.get("matchWinner") else None,
        "tossWinner": str(raw.get("tossWinner")) if raw.get("tossWinner") else None,
        "tossChoice": str(raw.get("tossChoice")) if raw.get("tossChoice") else None,
        "team1": {
            "name": t1_name,
            "shortName": t1_info.get("shortname"),
            "logoUrl": t1_info.get("img"),
        },
        "team2": {
            "name": t2_name,
            "shortName": t2_info.get("shortname"),
            "logoUrl": t2_info.get("img"),
        },
        "innings": innings,
        "raw": raw,
    }


def normalize_cricketdata_scorecard(raw_data: dict[str, Any]) -> dict[str, Any]:
    """Normalize CricketData /v1/match_scorecard response into innings + batting + bowling cards."""
    base = normalize_cricketdata_match(raw_data)
    sc_list = raw_data.get("scorecard") or []
    detailed_innings = []
    for idx, sc in enumerate(sc_list):
        bat_cards = []
        for pos, b in enumerate(sc.get("batting") or [], start=1):
            batter = b.get("batsman") or {}
            bat_cards.append(
                {
                    "playerName": str(batter.get("name") or b.get("batsmanName") or "Unknown"),
                    "externalPlayerId": str(batter.get("id")) if batter.get("id") else None,
                    "battingPosition": pos,
                    "runs": int(b.get("r") or 0),
                    "ballsFaced": int(b.get("b") or 0),
                    "fours": int(b.get("4s") or 0),
                    "sixes": int(b.get("6s") or 0),
                    "strikeRate": float(b.get("sr") or 0.0),
                    "isOut": str(b.get("dismissal") or "").lower() not in ("", "not out"),
                    "dismissalKind": str(b.get("dismissal")) if b.get("dismissal") else None,
                    "dismissalText": str(b.get("dismissal-text")) if b.get("dismissal-text") else None,
                }
            )
        bowl_cards = []
        for bw in sc.get("bowling") or []:
            bowler = bw.get("bowler") or {}
            overs_val = float(bw.get("o") or 0)
            bowl_cards.append(
                {
                    "playerName": str(bowler.get("name") or bw.get("bowlerName") or "Unknown"),
                    "externalPlayerId": str(bowler.get("id")) if bowler.get("id") else None,
                    "overs": overs_val,
                    "ballsBowled": parse_overs_to_legal_balls(overs_val, 6),
                    "maidens": int(bw.get("m") or 0),
                    "runsConceded": int(bw.get("r") or 0),
                    "wickets": int(bw.get("w") or 0),
                    "economy": float(bw.get("eco") or 0.0),
                    "wides": int(bw.get("wd") or 0),
                    "noballs": int(bw.get("nb") or 0),
                }
            )
        extras_obj = sc.get("extras") or {}
        totals_obj = sc.get("totals") or {}
        detailed_innings.append(
            {
                "inningsNumber": idx + 1,
                "inningLabel": str(sc.get("inning") or ""),
                "runs": int(totals_obj.get("R") or (base["innings"][idx]["runs"] if idx < len(base["innings"]) else 0)),
                "wickets": int(totals_obj.get("W") or (base["innings"][idx]["wickets"] if idx < len(base["innings"]) else 0)),
                "overs": float(totals_obj.get("O") or (base["innings"][idx]["overs"] if idx < len(base["innings"]) else 0.0)),
                "extrasTotal": int(extras_obj.get("r") or 0),
                "batting": bat_cards,
                "bowling": bowl_cards,
            }
        )
    base["detailedInnings"] = detailed_innings
    return base


class CricketDataClient:
    def __init__(self):
        self.api_key = os.environ.get("CRICKETDATA_API_KEY", "").strip()
        self.base_url = "https://api.cricapi.com/v1"
        self.daily_limit = 100

    def is_configured(self) -> bool:
        return len(self.api_key) > 0

    def _get(self, path: str, params: Optional[dict[str, Any]] = None, retries: int = 2) -> dict[str, Any]:
        if not self.is_configured():
            return {"ok": False, "error": "CRICKETDATA_API_KEY is not configured in backend/.env", "http_status": None}

        query = dict(params or {})
        query["apikey"] = self.api_key
        url = f"{self.base_url}{path}"

        for attempt in range(retries + 1):
            started = time.time()
            try:
                resp = requests.get(url, params=query, timeout=12)
                duration_ms = int((time.time() - started) * 1000)
                payload = resp.json() if resp.content else {}
                info = payload.get("info") or {}
                hits_used = info.get("hitsUsed")
                hits_limit = info.get("hitsLimit", self.daily_limit)
                remaining = (hits_limit - hits_used) if (hits_used is not None and hits_limit is not None) else None

                if resp.status_code >= 500 and attempt < retries:
                    time.sleep(1.5 * (2 ** attempt))
                    continue

                if resp.status_code != 200 or payload.get("status") != "success":
                    return {
                        "ok": False,
                        "http_status": resp.status_code,
                        "duration_ms": duration_ms,
                        "remaining": remaining,
                        "error": str(payload.get("reason") or f"HTTP {resp.status_code}"),
                    }

                return {
                    "ok": True,
                    "http_status": resp.status_code,
                    "duration_ms": duration_ms,
                    "remaining": remaining,
                    "data": payload.get("data"),
                }
            except requests.RequestException as exc:
                if attempt < retries:
                    time.sleep(1.5 * (2 ** attempt))
                    continue
                return {"ok": False, "http_status": None, "duration_ms": 0, "error": str(exc)}

        return {"ok": False, "http_status": None, "duration_ms": 0, "error": "Max retries exceeded"}

    def fetch_current_matches(self) -> dict[str, Any]:
        res = self._get("/currentMatches", {"offset": 0})
        if not res.get("ok"):
            return res
        raw_list = res.get("data") or []
        res["matches"] = [normalize_cricketdata_match(m) for m in raw_list]
        return res

    def fetch_match_scorecard(self, external_match_id: str) -> dict[str, Any]:
        res = self._get("/match_scorecard", {"id": external_match_id})
        if not res.get("ok"):
            return res
        data = res.get("data")
        if not isinstance(data, dict):
            return {"ok": False, "http_status": res.get("http_status"), "error": "Empty scorecard payload"}
        res["scorecard"] = normalize_cricketdata_scorecard(data)
        return res
