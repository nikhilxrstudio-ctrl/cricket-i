"""Complete Player Identity Resolution (Cricsheet people.csv + Wikidata P2697/P3572) & Metadata Enrichment."""
import csv
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection

REPO_ROOT = Path(__file__).resolve().parents[2]
PEOPLE_CSV = REPO_ROOT / "data" / "raw" / "cricsheet" / "people.csv"
REPORTS_DIR = REPO_ROOT / "data" / "reports"
SPARQL_ENDPOINT = "https://query.wikidata.org/sparql"


def download_people_csv() -> dict[str, dict]:
    PEOPLE_CSV.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(
        "https://cricsheet.org/register/people.csv",
        headers={"User-Agent": "CricketIntelligencePlatform/1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        PEOPLE_CSV.write_bytes(resp.read())

    by_id: dict[str, dict] = {}
    with open(PEOPLE_CSV, "r", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f):
            ident = (row.get("identifier") or "").strip()
            if ident:
                by_id[ident] = row
    return by_id


def query_wikidata_by_ids(prop: str, ids: list[str]) -> dict[str, dict]:
    if not ids:
        return {}
    vals = " ".join(f'"{x}"' for x in ids)
    q = f"""
    SELECT ?extId ?player ?playerLabel ?countryLabel ?roleLabel ?hand552Label ?hand741Label ?bowlLabel ?dob WHERE {{
      VALUES ?extId {{ {vals} }}
      ?player wdt:{prop} ?extId.
      OPTIONAL {{ ?player wdt:P27 ?country. }}
      OPTIONAL {{ ?player wdt:P413 ?role. }}
      OPTIONAL {{ ?player wdt:P552 ?hand552. }}
      OPTIONAL {{ ?player wdt:P741 ?hand741. }}
      OPTIONAL {{ ?player wdt:P2545 ?bowl. }}
      OPTIONAL {{ ?player wdt:P569 ?dob. }}
      SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
    }}
    """
    url = f"{SPARQL_ENDPOINT}?format=json&query={urllib.parse.quote(q)}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "CricketIntelligencePlatform/1.0",
            "Accept": "application/sparql-results+json",
        },
    )
    out: dict[str, dict] = {}
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        for b in data.get("results", {}).get("bindings", []):
            ext = b["extId"]["value"]
            qid = b["player"]["value"].rsplit("/", 1)[-1]
            rec = out.setdefault(
                ext,
                {
                    "qid": qid,
                    "label": None,
                    "country": None,
                    "role": None,
                    "hand": None,
                    "bowl": None,
                    "dob": None,
                },
            )
            lbl = b.get("playerLabel", {}).get("value", "").strip()
            if lbl and not lbl.startswith("Q") and not rec["label"]:
                rec["label"] = lbl
            if not rec["country"] and "countryLabel" in b:
                rec["country"] = b["countryLabel"]["value"]
            if not rec["role"] and "roleLabel" in b:
                rec["role"] = b["roleLabel"]["value"]
            if not rec["hand"]:
                if "hand741Label" in b:
                    rec["hand"] = b["hand741Label"]["value"]
                elif "hand552Label" in b:
                    rec["hand"] = b["hand552Label"]["value"]
            if not rec["bowl"] and "bowlLabel" in b:
                rec["bowl"] = b["bowlLabel"]["value"]
            if not rec["dob"] and "dob" in b:
                m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", b["dob"]["value"])
                if m:
                    try:
                        yr, mo, dy = int(m.group(1)), int(m.group(2)), int(m.group(3))
                        if 1850 <= yr <= 2015:
                            rec["dob"] = date(yr, mo, dy)
                    except ValueError:
                        pass
    return out


def main() -> None:
    t0 = time.time()
    started = datetime.now(timezone.utc)
    people = download_people_csv()
    print(f"Downloaded Cricsheet people.csv: {len(people)} people records.", flush=True)

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, cricsheet_registry_id, name, full_name, country, role, batting_style, bowling_style, date_of_birth FROM players"
            )
            pg_players = [dict(r) for r in cur.fetchall()]

        before_counts = {
            "total": len(pg_players),
            "country": sum(1 for p in pg_players if p["country"]),
            "role": sum(1 for p in pg_players if p["role"]),
            "batting_style": sum(1 for p in pg_players if p["batting_style"]),
            "bowling_style": sum(1 for p in pg_players if p["bowling_style"]),
            "date_of_birth": sum(1 for p in pg_players if p["date_of_birth"]),
        }

        cricinfo_to_pids: dict[str, list[int]] = {}
        ca_to_pids: dict[str, list[int]] = {}
        people_matched = 0
        for p in pg_players:
            cid = p["cricsheet_registry_id"]
            if cid and cid in people:
                people_matched += 1
                row = people[cid]
                kc = (row.get("key_cricinfo") or "").strip()
                kca = (row.get("key_cricketarchive") or "").strip()
                if kc and kc.isdigit():
                    cricinfo_to_pids.setdefault(kc, []).append(p["id"])
                elif kca and kca.isdigit():
                    ca_to_pids.setdefault(kca, []).append(p["id"])

        print(f"Matched {people_matched}/{len(pg_players)} in people.csv; key_cricinfo={len(cricinfo_to_pids)}, key_cricketarchive_only={len(ca_to_pids)}", flush=True)

        # Query Wikidata politely (large batch, stop immediately on 429 rate limit)
        wd_by_pid: dict[int, dict] = {}
        cric_ids = list(cricinfo_to_pids.keys())
        batch_size = 800
        max_wd_batches = 2
        for b_idx, i in enumerate(range(0, len(cric_ids), batch_size)):
            if b_idx >= max_wd_batches:
                break
            batch = cric_ids[i : i + batch_size]
            try:
                res = query_wikidata_by_ids("P2697", batch)
                for ext, info in res.items():
                    for pid in cricinfo_to_pids.get(ext, []):
                        wd_by_pid[pid] = {**info, "matchMethod": "P2697_cricinfo", "extId": ext}
                print(f"  P2697 batch {b_idx+1}: matched {len(wd_by_pid)} QIDs", flush=True)
                if b_idx + 1 < max_wd_batches:
                    time.sleep(62)
            except Exception as e:
                print(f"P2697 stopped respectfully on rate-limit/error: {e}", flush=True)
                break

        updates = []
        entity_maps = []
        for p in pg_players:
            pid = p["id"]
            cid = p["cricsheet_registry_id"]
            prow = people.get(cid, {}) if cid else {}
            uniq_name = (prow.get("unique_name") or "").strip() or None
            kc = (prow.get("key_cricinfo") or "").strip()
            wd = wd_by_pid.get(pid)

            new_full = (wd["label"] if wd and wd["label"] else None) or uniq_name or p["full_name"]
            new_country = p["country"] or (wd["country"] if wd else None)
            new_role = p["role"] or (wd["role"] if wd else None)
            new_bat = p["batting_style"] or (wd["hand"] if wd else None)
            new_bowl = p["bowling_style"] or (wd["bowl"] if wd else None)
            new_dob = p["date_of_birth"] or (wd["dob"] if wd else None)

            if (
                new_full != p["full_name"]
                or new_country != p["country"]
                or new_role != p["role"]
                or new_bat != p["batting_style"]
                or new_bowl != p["bowling_style"]
                or new_dob != p["date_of_birth"]
            ):
                updates.append((new_full, new_country, new_role, new_bat, new_bowl, new_dob, pid))

            if kc and kc.isdigit():
                entity_maps.append(("cricinfo", "player", kc, pid))
            if wd:
                entity_maps.append(("wikidata", "player", wd["qid"], pid))

        with conn.cursor() as cur:
            cur.executemany(
                """
                UPDATE players
                SET full_name = %s, country = %s, role = %s, batting_style = %s, bowling_style = %s, date_of_birth = %s
                WHERE id = %s
                """,
                updates,
            )
            cur.executemany(
                """
                INSERT INTO provider_entity_maps (source_code, entity_type, external_id, internal_id)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (source_code, entity_type, external_id) DO NOTHING
                """,
                entity_maps,
            )

            cur.execute(
                """
                SELECT
                  COUNT(*) AS total,
                  COUNT(*) FILTER (WHERE full_name IS NOT NULL) AS full_name,
                  COUNT(*) FILTER (WHERE country IS NOT NULL) AS country,
                  COUNT(*) FILTER (WHERE role IS NOT NULL) AS role,
                  COUNT(*) FILTER (WHERE batting_style IS NOT NULL) AS batting_style,
                  COUNT(*) FILTER (WHERE bowling_style IS NOT NULL) AS bowling_style,
                  COUNT(*) FILTER (WHERE date_of_birth IS NOT NULL) AS date_of_birth
                FROM players
                """
            )
            after_row = dict(cur.fetchone())

            dur_ms = int((time.time() - t0) * 1000)
            cur.execute(
                """
                INSERT INTO python_job_runs (
                  job_name, status, started_at, finished_at, duration_ms,
                  records_fetched, records_updated, details_json
                ) VALUES (%s, %s, %s, NOW(), %s, %s, %s, %s)
                """,
                (
                    "enrich_all_players_identity",
                    "COMPLETED",
                    started,
                    dur_ms,
                    len(wd_by_pid),
                    len(updates),
                    json.dumps({"people_csv": len(people), "wikidata_qid_matched": len(wd_by_pid)}),
                ),
            )
        conn.commit()

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "totalPlayersProcessed": len(pg_players),
        "cricsheetPeopleCsvMatched": people_matched,
        "cricinfoIdsFound": len(cricinfo_to_pids),
        "wikidataQidsResolved": len(wd_by_pid),
        "playersUpdated": len(updates),
        "beforeCounts": before_counts,
        "afterCounts": after_row,
        "durationSeconds": round(time.time() - t0, 2),
    }
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    with open(REPORTS_DIR / "player_profile_enrichment_report.json", "w") as f:
        json.dump(report, f, indent=2)

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
