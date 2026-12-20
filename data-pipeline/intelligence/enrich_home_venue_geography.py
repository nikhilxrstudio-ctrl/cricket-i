"""Task 16 — Verified Geographic Enrichment for teams.country & venues.country (localhost ONLY).

Safety guarantees:
- Refuses to run unless DATABASE_URL points to localhost/127.0.0.1.
- Only updates rows WHERE country IS NULL (never overwrites existing verified values).
- Uses ONLY unambiguous, well-known cricket city->country and team->country mappings.
- Leaves unknown or ambiguous entities NULL (never guesses or fabricates).
"""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

# Verify localhost strictly BEFORE importing/connecting
env_db = ""
with open(REPO_ROOT / "backend" / ".env", "r", encoding="utf-8") as f:
    for line in f:
        s = line.strip()
        if s.startswith("DATABASE_URL="):
            val = s.split("=", 1)[1].strip().strip('"\'')
            env_db = val
host_m = re.search(r"@([^:/?]+)", env_db)
host = host_m.group(1) if host_m else "UNKNOWN"
assert host in ("localhost", "127.0.0.1"), f"REFUSING: DB host is {host}, not localhost!"

from common.database import get_connection

CITY_TO_COUNTRY = {
    # India
    "ahmedabad": "India", "mumbai": "India", "delhi": "India", "new delhi": "India",
    "kolkata": "India", "chennai": "India", "bengaluru": "India", "bangalore": "India",
    "hyderabad": "India", "pune": "India", "jaipur": "India", "lucknow": "India",
    "mohali": "India", "chandigarh": "India", "dharamsala": "India", "dharamshala": "India",
    "indore": "India", "nagpur": "India", "rajkot": "India", "visakhapatnam": "India",
    "guwahati": "India", "ranchi": "India", "kanpur": "India", "cuttack": "India",
    "thiruvananthapuram": "India", "vadodara": "India", "navi mumbai": "India",
    "mullanpur": "India", "raipur": "India", "dehradun": "India", "greater noida": "India",
    # Australia
    "melbourne": "Australia", "sydney": "Australia", "brisbane": "Australia", "adelaide": "Australia",
    "perth": "Australia", "hobart": "Australia", "canberra": "Australia", "geelong": "Australia",
    "gold coast": "Australia", "cairns": "Australia", "darwin": "Australia", "townsville": "Australia",
    "launceston": "Australia", "alice springs": "Australia", "ballarat": "Australia", "bendigo": "Australia",
    # England / UK
    "london": "England", "manchester": "England", "birmingham": "England", "leeds": "England",
    "nottingham": "England", "southampton": "England", "bristol": "England", "chester-le-street": "England",
    "cardiff": "England", "taunton": "England", "hove": "England", "chelmsford": "England",
    "canterbury": "England", "derby": "England", "leicester": "England", "northampton": "England",
    "worcester": "England", "scarborough": "England", "uxbridge": "England", "beckenham": "England",
    # South Africa
    "johannesburg": "South Africa", "cape town": "South Africa", "centurion": "South Africa",
    "durban": "South Africa", "gqeberha": "South Africa", "port elizabeth": "South Africa",
    "bloemfontein": "South Africa", "paarl": "South Africa", "east london": "South Africa",
    "potchefstroom": "South Africa", "benoni": "South Africa", "kimberley": "South Africa",
    "pietermaritzburg": "South Africa",
    # New Zealand
    "auckland": "New Zealand", "wellington": "New Zealand", "christchurch": "New Zealand",
    "hamilton": "New Zealand", "mount maunganui": "New Zealand", "napier": "New Zealand",
    "dunedin": "New Zealand", "nelson": "New Zealand", "queenstown": "New Zealand",
    "new plymouth": "New Zealand", "tauranga": "New Zealand", "lincoln": "New Zealand",
    # Pakistan
    "lahore": "Pakistan", "karachi": "Pakistan", "rawalpindi": "Pakistan", "multan": "Pakistan",
    "faisalabad": "Pakistan", "peshawar": "Pakistan", "islamabad": "Pakistan", "quetta": "Pakistan",
    # Sri Lanka
    "colombo": "Sri Lanka", "kandy": "Sri Lanka", "pallekele": "Sri Lanka", "galle": "Sri Lanka",
    "dambulla": "Sri Lanka", "hambantota": "Sri Lanka", "katunayake": "Sri Lanka",
    # Bangladesh
    "dhaka": "Bangladesh", "mirpur": "Bangladesh", "chattogram": "Bangladesh", "chittagong": "Bangladesh",
    "sylhet": "Bangladesh", "khulna": "Bangladesh", "fatullah": "Bangladesh",
    # UAE
    "dubai": "United Arab Emirates", "abu dhabi": "United Arab Emirates", "sharjah": "United Arab Emirates",
    "ajman": "United Arab Emirates",
    # West Indies (mapped consistently to West Indies for cricket home logic)
    "bridgetown": "West Indies", "port of spain": "West Indies", "kingston": "West Indies",
    "gros islet": "West Indies", "st lucia": "West Indies", "north sound": "West Indies",
    "antigua": "West Indies", "providence": "West Indies", "tarouba": "West Indies",
    "basseterre": "West Indies", "st kitts": "West Indies", "kingstown": "West Indies",
    "roseau": "West Indies", "st george's": "West Indies", "grenada": "West Indies",
    "lauderhill": "United States", "dallas": "United States", "new york": "United States",
    "morrisville": "United States", "grand prairie": "United States",
    # Zimbabwe / Ireland / Scotland / Netherlands / Associates
    "harare": "Zimbabwe", "bulawayo": "Zimbabwe", "dublin": "Ireland", "belfast": "Ireland",
    "breedy": "Ireland", "edinburgh": "Scotland", "aberdeen": "Scotland", "amstelveen": "Netherlands",
    "rotterdam": "Netherlands", "the hague": "Netherlands", "deventer": "Netherlands",
    "kirtipur": "Nepal", "pokhara": "Nepal", "windhoek": "Namibia", "al amerat": "Oman",
    "muscat": "Oman", "toronto": "Canada", "king city": "Canada", "hong kong": "Hong Kong",
    "kuala lumpur": "Malaysia", "singapore": "Singapore", "bangkok": "Thailand",
}

TEAM_TO_COUNTRY = {
    # National teams (men & women)
    "india": "India", "india women": "India",
    "australia": "Australia", "australia women": "Australia",
    "england": "England", "england women": "England",
    "pakistan": "Pakistan", "pakistan women": "Pakistan",
    "south africa": "South Africa", "south africa women": "South Africa",
    "new zealand": "New Zealand", "new zealand women": "New Zealand",
    "sri lanka": "Sri Lanka", "sri lanka women": "Sri Lanka",
    "bangladesh": "Bangladesh", "bangladesh women": "Bangladesh",
    "west indies": "West Indies", "west indies women": "West Indies",
    "zimbabwe": "Zimbabwe", "zimbabwe women": "Zimbabwe",
    "ireland": "Ireland", "ireland women": "Ireland",
    "scotland": "Scotland", "scotland women": "Scotland",
    "netherlands": "Netherlands", "netherlands women": "Netherlands",
    "afghanistan": "Afghanistan",
    "united arab emirates": "United Arab Emirates", "united arab emirates women": "United Arab Emirates",
    "united states of america": "United States", "usa": "United States", "united states women": "United States",
    "nepal": "Nepal", "nepal women": "Nepal",
    "oman": "Oman", "namibia": "Namibia", "namibia women": "Namibia",
    "canada": "Canada", "hong kong": "Hong Kong", "malaysia": "Malaysia", "singapore": "Singapore",
    "thailand": "Thailand", "thailand women": "Thailand", "papua new guinea": "Papua New Guinea",
    # Major IPL franchises
    "mumbai indians": "India", "chennai super kings": "India", "royal challengers bangalore": "India",
    "royal challengers bengaluru": "India", "kolkata knight riders": "India", "delhi capitals": "India",
    "delhi daredevils": "India", "rajasthan royals": "India", "sunrisers hyderabad": "India",
    "punjab kings": "India", "kings xi punjab": "India", "gujarat titans": "India",
    "lucknow super giants": "India",
    # BBL / WBBL franchises
    "sydney sixers": "Australia", "sydney sixers women": "Australia",
    "sydney thunder": "Australia", "sydney thunder women": "Australia",
    "melbourne stars": "Australia", "melbourne stars women": "Australia",
    "melbourne renegades": "Australia", "melbourne renegades women": "Australia",
    "brisbane heat": "Australia", "brisbane heat women": "Australia",
    "perth scorchers": "Australia", "perth scorchers women": "Australia",
    "hobart hurricanes": "Australia", "hobart hurricanes women": "Australia",
    "adelaide strikers": "Australia", "adelaide strikers women": "Australia",
    # PSL franchises
    "lahore qalandars": "Pakistan", "karachi kings": "Pakistan", "islamabad united": "Pakistan",
    "peshawar zalmi": "Pakistan", "multan sultans": "Pakistan", "quetta gladiators": "Pakistan",
    # SA20 franchises
    "mi cape town": "South Africa", "pretoria capitals": "South Africa", "sunrisers eastern cape": "South Africa",
    "paarl royals": "South Africa", "durban's super giants": "South Africa", "joburg super kings": "South Africa",
    # ILT20 franchises
    "gulf giants": "United Arab Emirates", "dubai capitals": "United Arab Emirates",
    "abu dhabi knight riders": "United Arab Emirates", "mi emirates": "United Arab Emirates",
    "sharjah warriorz": "United Arab Emirates", "desert vipers": "United Arab Emirates",
}


def main() -> None:
    venues_updated = 0
    teams_updated = 0
    with get_connection() as conn:
        cur = conn.cursor()

        cur.execute("SELECT id, name, city FROM venues WHERE country IS NULL")
        for r in cur.fetchall():
            city = (r["city"] or "").strip().lower()
            name_l = (r["name"] or "").strip().lower()
            country = CITY_TO_COUNTRY.get(city)
            if not country:
                for ck, cv in CITY_TO_COUNTRY.items():
                    if f", {ck}" in name_l:
                        country = cv
                        break
            if country:
                cur.execute("UPDATE venues SET country = %s WHERE id = %s AND country IS NULL", (country, r["id"]))
                venues_updated += cur.rowcount

        cur.execute("SELECT id, name FROM teams WHERE country IS NULL")
        for r in cur.fetchall():
            name_l = (r["name"] or "").strip().lower()
            country = TEAM_TO_COUNTRY.get(name_l)
            if country:
                cur.execute("UPDATE teams SET country = %s WHERE id = %s AND country IS NULL", (country, r["id"]))
                teams_updated += cur.rowcount

        conn.commit()

        cur.execute("SELECT COUNT(*) AS total, COUNT(country) AS with_country FROM venues")
        v_cov = dict(cur.fetchone())
        cur.execute("SELECT COUNT(*) AS total, COUNT(country) AS with_country FROM teams")
        t_cov = dict(cur.fetchone())

        cur.execute(
            """
            SELECT
                COUNT(*) AS decided_matches,
                COUNT(CASE WHEN v.country IS NOT NULL AND (t1.country IS NOT NULL OR t2.country IS NOT NULL) THEN 1 END) AS covered_matches,
                COUNT(CASE WHEN v.country IS NOT NULL AND t1.country = v.country THEN 1 END) AS t1_home_matches,
                COUNT(CASE WHEN v.country IS NOT NULL AND t2.country = v.country THEN 1 END) AS t2_home_matches,
                COUNT(CASE WHEN v.country IS NOT NULL AND t1.country IS NOT NULL AND t2.country IS NOT NULL AND t1.country <> v.country AND t2.country <> v.country THEN 1 END) AS neutral_matches
            FROM matches m
            JOIN teams t1 ON t1.id = m.team1_id
            JOIN teams t2 ON t2.id = m.team2_id
            LEFT JOIN venues v ON v.id = m.venue_id
            WHERE m.winner_id IS NOT NULL
            """
        )
        match_cov = dict(cur.fetchone())

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "dbHost": host,
        "venuesUpdatedNow": venues_updated,
        "teamsUpdatedNow": teams_updated,
        "venueCoverage": v_cov,
        "teamCoverage": t_cov,
        "decidedMatchHomeCoverage": match_cov,
        "coveragePct": round((int(match_cov["covered_matches"]) / max(1, int(match_cov["decided_matches"]))) * 100.0, 2),
        "mappingMethod": "Unambiguous curated cricket city->country & national/major-franchise team->country dictionaries (UNKNOWN left NULL).",
    }
    out_path = REPO_ROOT / "data" / "reports" / "task16_home_venue_mapping_coverage.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
