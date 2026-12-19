"""TheSportsDB Free Public v1 Cricket Fixtures Client (30-day discovery + recent status)."""
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
import requests


def infer_format(league_name: str, event_name: str = "") -> str:
    blob = f"{league_name} {event_name}".lower()
    if "test" in blob or "sheffield" in blob:
        return "Test"
    if "one day" in blob or "odi" in blob or "world cup" in blob:
        return "ODI"
    if any(k in blob for k in ("t20", "big bash", "premier league", "ipl", "bbl", "psl", "cpl", "sa20", "ilt20", "hundred", "blast")):
        return "T20"
    return "Other"


def map_tsdb_status(status_raw: Optional[str], match_date_str: str) -> tuple[str, str, bool]:
    st = (status_raw or "").strip().lower()
    if any(k in st for k in ("ft", "finished", "completed", "match finished", "aet")):
        return "Finished", "COMPLETED_PENDING_DETAILS", False
    if "abandon" in st:
        return "Abandoned", "ABANDONED", False
    if "cancel" in st:
        return "Cancelled", "CANCELLED", False
    if "postpon" in st:
        return "Postponed", "POSTPONED", False
    if any(k in st for k in ("live", "in play", "1st", "2nd", "innings")):
        return "LIVE", "LIVE", True
    return "SCHEDULED", "SCHEDULED", False


def clean_team_name(raw: str) -> str:
    return raw.replace(" Cricket", "").strip()


class TheSportsDBClient:
    def __init__(self, base_url: str = "https://www.thesportsdb.com/api/v1/json/123"):
        self.base_url = base_url.rstrip("/")
        self.session = requests.Session()

    def _parse_event(self, ev: dict[str, Any], fallback_date: str = "") -> Optional[dict[str, Any]]:
        eid = str(ev.get("idEvent") or "")
        home = clean_team_name(str(ev.get("strHomeTeam") or ""))
        away = clean_team_name(str(ev.get("strAwayTeam") or ""))
        if not eid or not home or not away:
            return None

        league = str(ev.get("strLeague") or "Cricket Fixture").strip()
        ev_date = str(ev.get("dateEvent") or fallback_date)
        if not ev_date:
            return None
        ev_time = str(ev.get("strTime") or "").strip()
        start_dt = None
        if ev_time:
            try:
                # Store naive UTC so PostgreSQL timestamp-without-tz (treated as UTC by Prisma) does not apply local server offset
                start_dt = datetime.fromisoformat(f"{ev_date}T{ev_time.split('+')[0].strip()}Z".replace("ZZ", "Z")).astimezone(timezone.utc).replace(tzinfo=None)
            except ValueError:
                start_dt = None

        status_text, lifecycle, is_live = map_tsdb_status(ev.get("strStatus"), ev_date)
        gender = "female" if any(k in league.lower() for k in ("women", "wbbl", "wpl")) else "male"

        return {
            "externalMatchId": eid,
            "name": str(ev.get("strEvent") or f"{home} vs {away}"),
            "leagueName": league,
            "format": infer_format(league, str(ev.get("strEvent") or "")),
            "gender": gender,
            "matchDate": ev_date,
            "startDatetime": start_dt,
            "venueName": str(ev.get("strVenue") or "").strip() or None,
            "city": str(ev.get("strCity") or "").strip() or None,
            "country": str(ev.get("strCountry") or "").strip() or None,
            "team1": {"name": home, "logoUrl": ev.get("strHomeTeamBadge")},
            "team2": {"name": away, "logoUrl": ev.get("strAwayTeamBadge")},
            "statusText": status_text,
            "lifecycleStatus": lifecycle,
            "isLive": is_live,
        }

    def fetch_league_wise_events(self) -> list[dict[str, Any]]:
        """Discover fixtures across all TheSportsDB cricket leagues via eventsnextleague & eventsseason."""
        out: list[dict[str, Any]] = []
        try:
            r = self.session.get(f"{self.base_url}/search_all_leagues.php", params={"s": "Cricket"}, timeout=10)
            if r.status_code != 200 or not r.text.strip():
                return out
            leagues = (r.json() or {}).get("countries") or (r.json() or {}).get("leagues") or []
            for lg in leagues:
                lid = lg.get("idLeague")
                if not lid:
                    continue
                for ep in (
                    f"{self.base_url}/eventsnextleague.php?id={lid}",
                    f"{self.base_url}/eventsseason.php?id={lid}&s=2026-2027",
                    f"{self.base_url}/eventsseason.php?id={lid}&s=2026",
                ):
                    try:
                        resp = self.session.get(ep, timeout=10)
                        if resp.status_code == 200 and resp.text.strip():
                            for ev in (resp.json() or {}).get("events") or []:
                                parsed = self._parse_event(ev)
                                if parsed:
                                    out.append(parsed)
                    except requests.RequestException:
                        continue
                    time.sleep(0.1)
        except requests.RequestException:
            pass
        return out

    def fetch_events_window(self, days_back: int = 3, days_ahead: int = 60) -> list[dict[str, Any]]:
        now_utc = datetime.now(timezone.utc)
        today_utc = datetime(now_utc.year, now_utc.month, now_utc.day, tzinfo=timezone.utc)
        results: list[dict[str, Any]] = []
        seen_ids: set[str] = set()

        # 1. League-wise discovery first
        for item in self.fetch_league_wise_events():
            if item["externalMatchId"] not in seen_ids:
                seen_ids.add(item["externalMatchId"])
                results.append(item)

        # 2. Day-by-day window discovery (-days_back .. +days_ahead)
        for offset in range(-days_back, days_ahead + 1):
            target = today_utc + timedelta(days=offset)
            date_str = target.strftime("%Y-%m-%d")
            url = f"{self.base_url}/eventsday.php"
            try:
                resp = self.session.get(url, params={"d": date_str, "s": "Cricket"}, timeout=10)
                if resp.status_code != 200 or not resp.text.strip():
                    continue
                events = (resp.json() or {}).get("events") or []
                for ev in events:
                    parsed = self._parse_event(ev, fallback_date=date_str)
                    if parsed and parsed["externalMatchId"] not in seen_ids:
                        seen_ids.add(parsed["externalMatchId"])
                        results.append(parsed)
            except requests.RequestException:
                continue
            time.sleep(0.12)
        return results
