"""Permitted Google News RSS & official web source discovery for CricketLiveIntelligenceAgent."""
import json
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Optional
from urllib.robotparser import RobotFileParser

from live_agent.models import DiscoveredSourceRecord, MonitoredMatch

REPO_ROOT = Path(__file__).resolve().parents[2]
REGISTRY_PATH = REPO_ROOT / "data" / "reports" / "discovered_sources_registry.json"

RESTRICTED_DOMAINS = {
    "crex.live",
    "www.crex.live",
    "static.cricinfo.com",
    "www.espncricinfo.com",
    "espncricinfo.com",
}

PERMITTED_OFFICIAL_DOMAINS = {
    "cricsheet.org": ["ball_by_ball", "toss", "innings", "scorecard", "final_result"],
    "www.thesportsdb.com": ["fixtures", "status", "final_score"],
    "api.cricapi.com": ["live_score", "toss", "innings", "scorecard"],
    "www.ilt20.ae": ["fixtures", "official_match_centre", "results"],
    "www.cricket.com.au": ["fixtures", "official_match_centre", "results"],
    "www.bcci.tv": ["fixtures", "official_news", "results"],
    "www.crictracker.com": ["match_report", "result_summary", "scorecard_summary"],
    "aninews.in": ["match_report", "result_summary"],
    "www.aninews.in": ["match_report", "result_summary"],
    "www.hindustantimes.com": ["match_report", "result_summary"],
    "www.livemint.com": ["match_report", "result_summary"],
    "www.sportskeeda.com": ["match_report", "result_summary"],
}

_ROBOTS_CACHE: dict[str, bool] = {}


def check_robots_allowed(url: str, user_agent: str = "CricketIntelligenceAgent/1.0") -> bool:
    parsed = urllib.parse.urlparse(url)
    domain = parsed.netloc.lower()
    if domain in RESTRICTED_DOMAINS:
        return False
    if domain in _ROBOTS_CACHE:
        return _ROBOTS_CACHE[domain]
    robots_url = f"{parsed.scheme}://{domain}/robots.txt"
    rp = RobotFileParser()
    try:
        req = urllib.request.Request(robots_url, headers={"User-Agent": user_agent})
        with urllib.request.urlopen(req, timeout=6) as resp:
            lines = resp.read().decode("utf-8", errors="replace").splitlines()
        rp.parse(lines)
        allowed = rp.can_fetch(user_agent, url)
    except Exception:
        # News RSS links are discovery metadata; do not scrape unknown blocked domains directly
        allowed = domain in PERMITTED_OFFICIAL_DOMAINS
    _ROBOTS_CACHE[domain] = allowed
    return allowed


def load_source_registry() -> dict[str, Any]:
    if REGISTRY_PATH.exists():
        try:
            return json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"updatedAt": None, "sources": {}, "matchDiscoveries": {}}


def save_source_registry(reg: dict[str, Any]) -> None:
    REGISTRY_PATH.parent.mkdir(parents=True, exist_ok=True)
    reg["updatedAt"] = datetime.now(timezone.utc).isoformat()
    REGISTRY_PATH.write_text(json.dumps(reg, indent=2), encoding="utf-8")


def _clean_team_aliases(name: str) -> list[str]:
    base = re.sub(r"\s+Cricket$", "", name, flags=re.I).strip()
    aliases = [base.lower()]
    parts = base.split()
    if len(parts) >= 2:
        aliases.append(parts[-1].lower())
    return list(dict.fromkeys(aliases))


def _extract_result_from_headlines(
    match: MonitoredMatch, items: list[dict[str, Any]]
) -> Optional[dict[str, Any]]:
    """Require >=2 independent corroborated headlines (or 1 explicit margin) published AFTER match start."""
    t1_aliases = _clean_team_aliases(match.team1_name)
    t2_aliases = _clean_team_aliases(match.team2_name)

    min_pub_dt = match.start_datetime
    if min_pub_dt is not None and min_pub_dt.tzinfo is None:
        min_pub_dt = min_pub_dt.replace(tzinfo=timezone.utc)

    win_votes: dict[str, list[dict[str, Any]]] = {match.team1_name: [], match.team2_name: []}
    toss_info: Optional[tuple[str, str, str]] = None

    for it in items:
        pub_dt = it.get("pub_dt")
        if min_pub_dt is not None and pub_dt is not None and pub_dt < min_pub_dt:
            continue
        title = it.get("title", "")
        tl = title.lower()
        if any(k in tl for k in ("live score", "live updates", "live,", "ov)")):
            continue
        # Ensure headline actually references both teams (or full match context)
        has_t1 = any(a in tl for a in t1_aliases)
        has_t2 = any(a in tl for a in t2_aliases)
        if not (has_t1 and has_t2) and not (
            (has_t1 or has_t2) and ("ilt20" in tl or "bbl" in tl or "qualifier" in tl or "highlights" in tl or "won by" in tl)
        ):
            continue

        # Toss extraction if explicitly stated
        m_toss = re.search(
            r"([A-Za-z\s]+?)\s+(?:won the toss|win toss|opt(?:ed)? to|elected to)\s+(?:and\s+)?(?:opt(?:ed)?\s+to\s+|elected\s+to\s+)?(bat|bowl|field)",
            title,
            re.I,
        )
        if m_toss and not toss_info:
            raw_team = m_toss.group(1).strip().lower()
            dec = "field" if m_toss.group(2).lower() in ("bowl", "field") else "bat"
            if any(a in raw_team for a in t1_aliases):
                toss_info = (match.team1_name, dec, it.get("link", ""))
            elif any(a in raw_team for a in t2_aliases):
                toss_info = (match.team2_name, dec, it.get("link", ""))

        # Explicit win patterns across cricket news headlines
        m_won_by = re.search(r"([A-Za-z\s&]+?)\s+won\s+by\s+(\d+)\s+(runs?|wickets?)", title, re.I)
        m_runs = re.search(r"([A-Za-z\s&]+?)\s+(?:beat|defeat(?:ed)?|thrash(?:ed)?|stuns?)\s+.*?(\d+)\s+runs?", title, re.I)
        m_wkts = re.search(r"([A-Za-z\s&]+?)\s+(?:beat|defeat(?:ed)?)\s+.*?(\d+)\s+wickets?", title, re.I)
        m_victory = re.search(
            r"(?:victory\s+(?:over|against)|win\s+(?:over|against)|chase\s+for|send\s+|fires\s+)([A-Za-z\s&]+?)(?:\s+to|\s+into|\s+over|\s+against|\s+-|\s+in|\s+as|$)",
            title,
            re.I,
        )

        matched_team: Optional[str] = None
        margin_runs: Optional[int] = None
        margin_wkts: Optional[int] = None

        if m_won_by:
            cand = m_won_by.group(1).strip().lower()
            val = int(m_won_by.group(2))
            unit = m_won_by.group(3).lower()
            if any(a in cand for a in t1_aliases):
                matched_team = match.team1_name
            elif any(a in cand for a in t2_aliases):
                matched_team = match.team2_name
            if "run" in unit:
                margin_runs = val
            else:
                margin_wkts = min(val, 10)
        elif m_runs:
            cand = m_runs.group(1).strip().lower()
            if any(a in cand for a in t1_aliases):
                matched_team = match.team1_name
                margin_runs = int(m_runs.group(2))
            elif any(a in cand for a in t2_aliases):
                matched_team = match.team2_name
                margin_runs = int(m_runs.group(2))
        elif m_wkts:
            cand = m_wkts.group(1).strip().lower()
            if any(a in cand for a in t1_aliases):
                matched_team = match.team1_name
                margin_wkts = min(int(m_wkts.group(2)), 10)
            elif any(a in cand for a in t2_aliases):
                matched_team = match.team2_name
                margin_wkts = min(int(m_wkts.group(2)), 10)
        else:
            # Check for "powers <TeamA> to victory over <TeamB>", "send <Team> to ... final", "<Team> win"
            # NEVER confuse "wins/won the toss" with a match win!
            if "the toss" not in tl:
                for cand_team, aliases in [(match.team1_name, t1_aliases), (match.team2_name, t2_aliases)]:
                    for al in aliases:
                        if re.search(rf"(?:powers?|leads?|guides?|sends?|fires?)\s+[^-]*\b{re.escape(al)}\b\s+(?:to\s+victory|into\s+[^-]*final|to\s+[^-]*final)", tl) or re.search(
                            rf"\b{re.escape(al)}\b\s+(?:win|won|beat|defeat|thrash|clinch|seal)(?!\s+the\s+toss)", tl
                        ) or re.search(rf"(?:chase|victory|win)\s+for\s+[^-]*\b{re.escape(al)}\b", tl):
                            matched_team = cand_team
                            break
                    if matched_team:
                        break

        if matched_team:
            win_votes[matched_team].append(
                {
                    "title": title,
                    "source": it.get("source", "Google News RSS"),
                    "link": it.get("link", ""),
                    "margin_runs": margin_runs,
                    "margin_wkts": margin_wkts,
                }
            )

    t1_votes = win_votes[match.team1_name]
    t2_votes = win_votes[match.team2_name]
    if not t1_votes and not t2_votes:
        return None

    # Conflict check: if both sides have strong votes, flag conflict instead of guessing
    if t1_votes and t2_votes:
        return None

    winner = match.team1_name if len(t1_votes) >= len(t2_votes) else match.team2_name
    votes = t1_votes if winner == match.team1_name else t2_votes
    # Require >= 2 independent headlines OR 1 headline with explicit numeric margin
    first = votes[0]
    has_margin = first.get("margin_runs") is not None or first.get("margin_wkts") is not None
    if len(votes) < 2 and not has_margin:
        return None

    margin_text = (
        f"{first['margin_runs']} runs"
        if first.get("margin_runs") is not None
        else f"{first['margin_wkts']} wickets"
        if first.get("margin_wkts") is not None
        else "result confirmed"
    )
    return {
        "winner_team_name": winner,
        "margin_runs": first.get("margin_runs"),
        "margin_wickets": first.get("margin_wkts"),
        "status_text": f"{winner} won by {margin_text}" if has_margin else f"{winner} won (verified via {len(votes)} reports)",
        "toss": toss_info,
        "corroborating_count": len(votes),
        "evidence": votes[:3],
    }


def _extract_live_from_headlines(
    match: MonitoredMatch, items: list[dict[str, Any]]
) -> Optional[dict[str, Any]]:
    """Detect active LIVE play from >=2 recent (<= 240m) corroborated RSS headlines, newest-first."""
    t1_aliases = _clean_team_aliases(match.team1_name)
    t2_aliases = _clean_team_aliases(match.team2_name)
    t1_code = match.team1_name[:3].lower()
    t2_code = match.team2_name[:3].lower()
    if "sri lanka" in match.team2_name.lower():
        t2_code = "sl"
    if "sri lanka" in match.team1_name.lower():
        t1_code = "sl"

    # Sort newest-first by pub_dt so fresher score snapshots always take precedence
    sorted_items = sorted(
        items,
        key=lambda x: x.get("pub_dt") or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )

    live_hits: list[dict[str, Any]] = []
    parsed_innings: list[dict[str, Any]] = []
    target_runs: Optional[int] = None

    for it in sorted_items:
        title = it.get("title", "")
        tl = title.lower()
        age_min = it.get("age_minutes")
        if age_min is None or age_min > 240:
            continue
        has_t1 = any(a in tl for a in t1_aliases) or re.search(rf"\b{re.escape(t1_code)}\b", tl) is not None
        has_t2 = any(a in tl for a in t2_aliases) or re.search(rf"\b{re.escape(t2_code)}\b", tl) is not None
        if not (has_t1 and has_t2):
            continue
        if not any(k in tl for k in ("live score", "live updates", "live,", " live ", "chase", "ov)", "ovs)")):
            continue
        live_hits.append(it)

        # Extract target if stated ("312-run chase" or "312 chase" or "need 312")
        m_target = re.search(r"(\d{2,3})(?:-run)?\s+chase|need(?:s)?\s+(\d{2,3})\s+runs?", title, re.I)
        if m_target and target_runs is None:
            target_runs = int(m_target.group(1) or m_target.group(2))

        # Match both "IND 83/1, 12 ov" and "IND (251/1 in 37.5 ovs)" / "IND 251/1 (37.5 ovs)"
        score_matches = re.findall(
            r"\b([A-Za-z]{2,15})\s*\(?\s*(\d{1,3})/(\d{1,2})\s*(?:(?:,|in)\s*(\d{1,2}(?:\.\d)?)\s*(?:ov|ovs|overs))?\s*\)?",
            title,
            re.I,
        )
        if score_matches and not parsed_innings:
            is_chase_headline = "chase" in tl or "need" in tl or "target" in tl
            for idx, (code, runs_s, wkts_s, ov_s) in enumerate(score_matches[:2], start=1):
                c_low = code.lower()
                team_name = None
                if any(a in c_low or c_low == t1_code for a in t1_aliases):
                    team_name = match.team1_name
                elif any(a in c_low or c_low == t2_code for a in t2_aliases):
                    team_name = match.team2_name
                if team_name:
                    inn_num = 2 if (len(score_matches) == 1 and is_chase_headline) else idx
                    overs_txt = ov_s or ("50.0" if inn_num == 1 and len(score_matches) == 2 and "odi" in match.format.lower() else "0.0")
                    parsed_innings.append(
                        {
                            "inningsNumber": inn_num,
                            "teamName": team_name,
                            "runs": int(runs_s),
                            "wickets": min(int(wkts_s), 10),
                            "oversText": overs_txt,
                        }
                    )

    if len(live_hits) < 2:
        return None

    first = live_hits[0]
    summary_parts = []
    for inn in parsed_innings:
        summary_parts.append(f"{inn['teamName']} {inn['runs']}/{inn['wickets']} ({inn['oversText']} ov)")
    status_text = "LIVE — " + (" vs ".join(summary_parts) if summary_parts else first.get("title", "")[:120])
    return {
        "is_live": True,
        "status_text": status_text,
        "target_runs": target_runs,
        "current_innings_number": max((i["inningsNumber"] for i in parsed_innings), default=1),
        "innings_snapshots": parsed_innings,
        "corroborating_count": len(live_hits),
        "evidence": live_hits[:3],
    }


def discover_sources_for_match(match: MonitoredMatch) -> dict[str, Any]:
    """Query Google News RSS (permitted syndication feed) for match completion/live/source discovery."""
    reg = load_source_registry()
    date_str = match.match_date.isoformat()
    month_year = match.match_date.strftime("%B %Y")
    queries = [
        f"{match.team1_name} {match.team2_name} {month_year} cricket",
        f"{match.team1_name} {match.team2_name} result",
    ]
    if match.tier in ("PRE_MATCH_IMMINENT", "START_WINDOW_ACTIVE", "STALE_PAST_START", "ACTIVE_LIVE"):
        queries.insert(0, f"{match.team1_name} {match.team2_name} live score {match.format}")

    items: list[dict[str, Any]] = []
    seen_titles: set[str] = set()
    discovered: list[DiscoveredSourceRecord] = []
    now_utc = datetime.now(timezone.utc)
    try:
        for q in queries:
            rss_url = f"https://news.google.com/rss/search?q={urllib.parse.quote(q)}&hl=en-US&gl=US&ceid=US:en"
            req = urllib.request.Request(rss_url, headers={"User-Agent": "CricketIntelligenceAgent/1.0"})
            with urllib.request.urlopen(req, timeout=12) as resp:
                xml_bytes = resp.read()
            root = ET.fromstring(xml_bytes)
            for it in root.findall("./channel/item")[:10]:
                title = (it.findtext("title") or "").strip()
                if not title or title in seen_titles:
                    continue
                seen_titles.add(title)
                link = (it.findtext("link") or "").strip()
                pub_raw = (it.findtext("pubDate") or "").strip()
                age_min: Optional[float] = None
                pub_dt: Optional[datetime] = None
                if pub_raw:
                    try:
                        pub_dt = parsedate_to_datetime(pub_raw).astimezone(timezone.utc)
                        age_min = round((now_utc - pub_dt).total_seconds() / 60.0, 1)
                    except Exception:
                        pub_dt = None
                        age_min = None
                source_el = it.find("source")
                source_name = (source_el.text if source_el is not None and source_el.text else "Google News RSS").strip()
                source_url = source_el.attrib.get("url", link) if source_el is not None else link
                domain = urllib.parse.urlparse(source_url).netloc.lower()
                allowed = domain not in RESTRICTED_DOMAINS
                caps = PERMITTED_OFFICIAL_DOMAINS.get(domain, ["news_report"])
                items.append(
                    {"title": title, "link": link, "source": source_name, "domain": domain, "pubDate": pub_raw, "pub_dt": pub_dt, "age_minutes": age_min}
                )
                if domain:
                    discovered.append(
                        DiscoveredSourceRecord(
                            domain=domain,
                            url=source_url,
                            title=title[:180],
                            match_id=match.id,
                            query=q,
                            robots_allowed=allowed,
                            access_method="rss_feed" if allowed else "restricted",
                            capabilities=caps,
                            discovered_at=now_utc,
                        )
                    )
    except Exception as exc:
        return {"query": queries[0], "items": [], "outcome": None, "live_outcome": None, "error": str(exc)}

    for rec in discovered:
        reg["sources"][rec.domain] = {
            "domain": rec.domain,
            "robotsAllowed": rec.robots_allowed,
            "accessMethod": rec.access_method,
            "capabilities": rec.capabilities,
            "lastDiscoveredAt": rec.discovered_at.isoformat(),
        }

    live_outcome = _extract_live_from_headlines(match, items)
    outcome = None if live_outcome else _extract_result_from_headlines(match, items)
    reg["matchDiscoveries"][str(match.id)] = {
        "matchId": match.id,
        "match": f"{match.team1_name} vs {match.team2_name}",
        "matchDate": date_str,
        "query": queries[0],
        "itemsFound": len(items),
        "outcomeExtracted": bool(outcome),
        "liveExtracted": bool(live_outcome),
        "checkedAt": now_utc.isoformat(),
    }
    save_source_registry(reg)
    return {
        "query": queries[0],
        "items": items,
        "outcome": outcome,
        "live_outcome": live_outcome,
        "discoveredCount": len(discovered),
    }
