"""Multi-source fallback acquisition manager with explicit source priority and provenance."""
import json
import urllib.request
from datetime import datetime, timezone
from typing import Any, Optional

from live_agent.google_search_research import discover_sources_for_match
from live_agent.models import CollectedMatchOutcome, FieldObservation, MonitoredMatch
from providers.cricketdata_client import CricketDataClient


def _norm_team(name: str) -> str:
    return (
        name.lower()
        .replace("cricket", "")
        .replace("women", "")
        .replace("  ", " ")
        .strip()
    )


def _match_team_name(candidate: str, match: MonitoredMatch) -> Optional[tuple[int, str]]:
    c = _norm_team(candidate)
    t1 = _norm_team(match.team1_name)
    t2 = _norm_team(match.team2_name)
    if c == t1 or c in t1 or t1 in c:
        return match.team1_id, match.team1_name
    if c == t2 or c in t2 or t2 in c:
        return match.team2_id, match.team2_name
    return None


def _check_thesportsdb_event(match: MonitoredMatch) -> Optional[CollectedMatchOutcome]:
    if not match.external_match_id or not str(match.external_match_id).isdigit():
        return None
    if match.source_code and match.source_code != "thesportsdb":
        return None
    url = f"https://www.thesportsdb.com/api/v1/json/123/lookupevent.php?id={match.external_match_id}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "CricketIntelligenceAgent/1.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        events = payload.get("events") or []
        if not events:
            return None
        ev = events[0]
        status = (ev.get("strStatus") or "").strip().upper()
        home_score = ev.get("intHomeScore")
        away_score = ev.get("intAwayScore")
        now = datetime.now(timezone.utc)

        if status in ("FT", "AOT", "FINISHED") and (home_score is not None or away_score is not None):
            h_team = ev.get("strHomeTeam") or match.team1_name
            a_team = ev.get("strAwayTeam") or match.team2_name
            winner_name = None
            winner_id = None
            try:
                hs = int(home_score)
                as_ = int(away_score)
                if hs > as_:
                    matched = _match_team_name(h_team, match)
                    if matched:
                        winner_id, winner_name = matched
                elif as_ > hs:
                    matched = _match_team_name(a_team, match)
                    if matched:
                        winner_id, winner_name = matched
            except Exception:
                pass
            status_text = (
                f"{winner_name} won ({h_team} {home_score} vs {a_team} {away_score})"
                if winner_name
                else f"Completed ({h_team} {home_score} vs {a_team} {away_score})"
            )
            return CollectedMatchOutcome(
                match_id=match.id,
                lifecycle_status="COMPLETED_PENDING_DETAILS",
                is_live=False,
                match_status_text=status_text,
                winner_team_name=winner_name,
                winner_team_id=winner_id,
                result_type="win" if winner_id else "completed",
                team1_score_text=str(home_score) if home_score is not None else None,
                team2_score_text=str(away_score) if away_score is not None else None,
                source_name="thesportsdb",
                source_url=url,
                source_priority=3,
                confidence=0.88,
                observations=[
                    FieldObservation(
                        field_name="status",
                        value=status_text,
                        source_name="thesportsdb",
                        source_priority=3,
                        source_url=url,
                        observed_at=now,
                        confidence=0.88,
                    )
                ],
                evidence_summary=f"TheSportsDB lookupevent {match.external_match_id}: strStatus={status}, score={home_score}-{away_score}",
            )
        if status in ("LIVE", "1H", "2H", "IN PLAY", "INPLAY"):
            return CollectedMatchOutcome(
                match_id=match.id,
                lifecycle_status="LIVE",
                is_live=True,
                match_status_text=f"Live ({ev.get('strEvent')})",
                source_name="thesportsdb",
                source_url=url,
                source_priority=3,
                confidence=0.82,
                evidence_summary=f"TheSportsDB lookupevent {match.external_match_id}: strStatus={status}",
            )
    except Exception:
        return None
    return None


def _check_cricketdata_live(match: MonitoredMatch, cd_items: list[dict[str, Any]]) -> Optional[CollectedMatchOutcome]:
    if not cd_items:
        return None
    now = datetime.now(timezone.utc)
    for fx in cd_items:
        t1_ok = _match_team_name(fx.get("team1", {}).get("name", ""), match)
        t2_ok = _match_team_name(fx.get("team2", {}).get("name", ""), match)
        if not (t1_ok and t2_ok):
            continue
        is_live = bool(fx.get("isLive"))
        status_text = fx.get("statusText") or "Match in progress"
        lifecycle = fx.get("lifecycleStatus") or ("LIVE" if is_live else "COMPLETED_PENDING_DETAILS")
        if lifecycle == "FINAL_SCORECARD_PENDING":
            lifecycle = "COMPLETED_PENDING_DETAILS"
        return CollectedMatchOutcome(
            match_id=match.id,
            lifecycle_status=lifecycle,  # type: ignore[arg-type]
            is_live=is_live,
            match_status_text=status_text,
            source_name="cricketdata",
            source_priority=2,
            confidence=0.95,
            observations=[
                FieldObservation(
                    field_name="live_status",
                    value=status_text,
                    source_name="cricketdata",
                    source_priority=2,
                    observed_at=now,
                    confidence=0.95,
                )
            ],
            evidence_summary=f"CricketData.org live match {fx.get('externalMatchId')}: {status_text}",
        )
    return None


def collect_for_monitored_match(
    match: MonitoredMatch,
    cricketdata_items: list[dict[str, Any]],
    enable_web_discovery: bool = True,
) -> Optional[CollectedMatchOutcome]:
    """Acquire best verified state from permitted providers in priority order."""
    # Priority 2: CricketData (if configured & returned items)
    cd_out = _check_cricketdata_live(match, cricketdata_items)
    if cd_out is not None:
        return cd_out

    # Priority 3: TheSportsDB lookupevent
    tsdb_out = _check_thesportsdb_event(match)
    if tsdb_out is not None:
        return tsdb_out

    # Priority 4: Permitted Google News RSS discovery for imminent / active / stale matches (skip already-won FINALIZATION_PENDING)
    if enable_web_discovery and (
        match.tier in ("PRE_MATCH_IMMINENT", "START_WINDOW_ACTIVE", "STALE_PAST_START", "ACTIVE_LIVE")
        or (match.tier == "FINALIZATION_PENDING" and match.winner_id is None)
    ):
        disc = discover_sources_for_match(match)
        out = disc.get("outcome")
        if out:
            matched_winner = _match_team_name(out["winner_team_name"], match)
            winner_id = matched_winner[0] if matched_winner else None
            winner_name = matched_winner[1] if matched_winner else out["winner_team_name"]
            toss_winner_name = None
            toss_dec = None
            if out.get("toss"):
                toss_winner_name, toss_dec, _ = out["toss"]
            first_ev = (out.get("evidence") or [{}])[0]
            now = datetime.now(timezone.utc)
            return CollectedMatchOutcome(
                match_id=match.id,
                lifecycle_status="COMPLETED_PENDING_DETAILS",
                is_live=False,
                match_status_text=out["status_text"],
                winner_team_name=winner_name,
                winner_team_id=winner_id,
                result_type="win",
                win_margin_runs=out.get("margin_runs"),
                win_margin_wickets=out.get("margin_wickets"),
                toss_winner_name=toss_winner_name,
                toss_decision=toss_dec,  # type: ignore[arg-type]
                source_name="google_news_rss",
                source_url=first_ev.get("link"),
                source_priority=4,
                confidence=0.84 if out.get("corroborating_count", 1) >= 2 else 0.78,
                observations=[
                    FieldObservation(
                        field_name="match_result",
                        value=out["status_text"],
                        source_name=first_ev.get("source", "Google News RSS"),
                        source_priority=4,
                        source_url=first_ev.get("link"),
                        observed_at=now,
                        confidence=0.84,
                    )
                ],
                evidence_summary=f"Corroborated via {out.get('corroborating_count')} news reports: {first_ev.get('title', '')[:140]}",
            )
        live_out = disc.get("live_outcome")
        if live_out:
            first_ev = (live_out.get("evidence") or [{}])[0]
            now = datetime.now(timezone.utc)
            return CollectedMatchOutcome(
                match_id=match.id,
                lifecycle_status="LIVE",
                is_live=True,
                match_status_text=live_out["status_text"],
                target_runs=live_out.get("target_runs"),
                current_innings_number=live_out.get("current_innings_number"),
                innings_snapshots=live_out.get("innings_snapshots") or [],
                source_name="google_news_rss",
                source_url=first_ev.get("link"),
                source_priority=4,
                confidence=0.82,
                observations=[
                    FieldObservation(
                        field_name="live_status",
                        value=live_out["status_text"],
                        source_name=first_ev.get("source", "Google News RSS"),
                        source_priority=4,
                        source_url=first_ev.get("link"),
                        observed_at=now,
                        confidence=0.82,
                    )
                ],
                evidence_summary=f"Live corroborated via {live_out.get('corroborating_count')} recent (<4h) reports: {first_ev.get('title', '')[:140]}",
            )
    return None


def fetch_cricketdata_snapshot() -> tuple[list[dict[str, Any]], str]:
    client = CricketDataClient()
    if not client.is_configured():
        return [], "UNCONFIGURED"
    res = client.fetch_current_matches()
    if not res.get("ok"):
        return [], f"FAILED: {res.get('error')}"
    return res.get("matches") or [], "SUCCESS"
