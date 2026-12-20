"""Automated Wikidata (CC0 1.0) cricketer metadata collector & PostgreSQL enricher."""
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection

REPO_ROOT = Path(__file__).resolve().parents[2]
REPORTS_DIR = REPO_ROOT / "data" / "reports"
SPARQL_ENDPOINT = "https://query.wikidata.org/sparql"


def fetch_wikidata_batch(limit: int, offset: int) -> list[dict]:
    query = f"""
    SELECT ?player ?playerLabel ?countryLabel ?roleLabel ?handLabel ?bowlLabel ?dob WHERE {{
      {{
        SELECT ?player WHERE {{
          ?player wdt:P31 wd:Q5; wdt:P106 wd:Q12299841.
        }}
        ORDER BY ?player
        LIMIT {limit}
        OFFSET {offset}
      }}
      OPTIONAL {{ ?player wdt:P27 ?country. }}
      OPTIONAL {{ ?player wdt:P413 ?role. }}
      OPTIONAL {{ ?player wdt:P552 ?hand. }}
      OPTIONAL {{ ?player wdt:P2545 ?bowl. }}
      OPTIONAL {{ ?player wdt:P569 ?dob. }}
      SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
    }}
    """
    url = f"{SPARQL_ENDPOINT}?format=json&query={urllib.parse.quote(query)}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "CricketIntelligencePlatform/1.0 (https://github.com/nikhilxrstudio-ctrl/cricket-i)",
            "Accept": "application/sparql-results+json",
        },
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        return payload.get("results", {}).get("bindings", [])


def parse_dob(raw: str | None) -> date | None:
    if not raw or len(raw) < 10:
        return None
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", raw)
    if not m:
        return None
    try:
        yr, mo, dy = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1850 <= yr <= 2015 and 1 <= mo <= 12 and 1 <= dy <= 31:
            return date(yr, mo, dy)
    except ValueError:
        return None
    return None


def main() -> None:
    started = datetime.now(timezone.utc)
    t0 = time.time()

    by_qid: dict[str, dict] = {}
    batch_size = 2000
    max_batches = 8  # Up to 16,000 cricketer entities responsibly
    fetched_rows = 0

    for i in range(max_batches):
        offset = i * batch_size
        try:
            rows = fetch_wikidata_batch(batch_size, offset)
        except Exception as e:
            print(f"Batch offset={offset} stopped: {e}", flush=True)
            break
        if not rows:
            break
        fetched_rows += len(rows)
        for b in rows:
            qid = b["player"]["value"].rsplit("/", 1)[-1]
            label = b.get("playerLabel", {}).get("value", "").strip()
            if not label or label.startswith("Q"):
                continue
            rec = by_qid.setdefault(
                qid,
                {"qid": qid, "label": label, "country": None, "role": None, "hand": None, "bowl": None, "dob": None},
            )
            if not rec["country"] and "countryLabel" in b:
                rec["country"] = b["countryLabel"]["value"]
            if not rec["role"] and "roleLabel" in b:
                rec["role"] = b["roleLabel"]["value"]
            if not rec["hand"] and "handLabel" in b:
                rec["hand"] = b["handLabel"]["value"]
            if not rec["bowl"] and "bowlLabel" in b:
                rec["bowl"] = b["bowlLabel"]["value"]
            if not rec["dob"] and "dob" in b:
                rec["dob"] = parse_dob(b["dob"]["value"])
        print(f"Fetched batch {i+1}: {len(rows)} bindings (unique QIDs: {len(by_qid)})", flush=True)
        if len(rows) < batch_size:
            break
        time.sleep(0.5)

    # Group Wikidata records by normalized label; keep ONLY unambiguous unique names
    wd_by_name: dict[str, list[dict]] = defaultdict(list)
    for rec in by_qid.values():
        wd_by_name[rec["label"].strip().lower()].append(rec)
    unique_wd = {k: v[0] for k, v in wd_by_name.items() if len(v) == 1}

    updated = 0
    matched_ambiguous = 0
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name, full_name, country, role, batting_style, bowling_style, date_of_birth FROM players")
            pg_players = [dict(r) for r in cur.fetchall()]

        pg_by_name: dict[str, list[dict]] = defaultdict(list)
        for p in pg_players:
            nm = (p["full_name"] or p["name"] or "").strip().lower()
            if nm:
                pg_by_name[nm].append(p)

        updates = []
        for nm, plist in pg_by_name.items():
            if len(plist) != 1:
                if nm in wd_by_name:
                    matched_ambiguous += 1
                continue
            if nm not in unique_wd:
                continue
            p = plist[0]
            wd = unique_wd[nm]
            new_country = p["country"] or wd["country"]
            new_role = p["role"] or wd["role"]
            new_bat = p["batting_style"] or wd["hand"]
            new_bowl = p["bowling_style"] or wd["bowl"]
            new_dob = p["date_of_birth"] or wd["dob"]
            if (
                new_country != p["country"]
                or new_role != p["role"]
                or new_bat != p["batting_style"]
                or new_bowl != p["bowling_style"]
                or new_dob != p["date_of_birth"]
            ):
                updates.append((new_country, new_role, new_bat, new_bowl, new_dob, p["id"]))

        with conn.cursor() as cur:
            cur.executemany(
                """
                UPDATE players
                SET country = %s, role = %s, batting_style = %s, bowling_style = %s, date_of_birth = %s
                WHERE id = %s
                """,
                updates,
            )
            updated = len(updates)

            # Log job run in python_job_runs
            dur_ms = int((time.time() - t0) * 1000)
            cur.execute(
                """
                INSERT INTO python_job_runs (
                  job_name, status, started_at, finished_at, duration_ms,
                  records_fetched, records_updated, records_skipped, details_json
                ) VALUES (%s, %s, %s, NOW(), %s, %s, %s, %s, %s)
                """,
                (
                    "enrich_players_wikidata",
                    "COMPLETED",
                    started,
                    dur_ms,
                    len(by_qid),
                    updated,
                    matched_ambiguous,
                    json.dumps({"license": "CC0 1.0", "source": "Wikidata SPARQL Q12299841"}),
                ),
            )
        conn.commit()

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": "Wikidata SPARQL (Q12299841)",
        "license": "CC0 1.0 Public Domain",
        "uniqueWikidataCricketersFetched": len(by_qid),
        "unambiguousNameMatchesUpdated": updated,
        "ambiguousSkipped": matched_ambiguous,
        "durationSeconds": round(time.time() - t0, 2),
    }
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    with open(REPORTS_DIR / "wikidata_player_enrichment_report.json", "w") as f:
        json.dump(report, f, indent=2)

    reg_path = REPORTS_DIR / "cricket_source_discovery_register.json"
    if reg_path.exists():
        reg = json.loads(reg_path.read_text(encoding="utf-8"))
        for s in reg.get("sources", []):
            if "Wikidata" in s.get("name", ""):
                s["integrationStatus"] = "INTEGRATED"
                s["importedRecords"] = updated
                s["lastCheckedAt"] = report["generatedAt"]
        reg_path.write_text(json.dumps(reg, indent=2), encoding="utf-8")

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
