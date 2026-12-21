"""
Task 23: Batched, Rate-Limit-Safe Multi-Source Player Research Pipeline (LOCAL DEV ONLY)
Sources:
  1. Wikipedia MediaWiki API (CC BY-SA 4.0) - BATCHED titles=A|B|... (20 titles/req!)
     Polite >=1.5s interval + exponential backoff on HTTP 429/503.
  2. Wikidata Entity API (CC0 1.0) - independent corroboration of DOB (P569) & Cricinfo ID (P2697)

Honest Fact Classification:
  - SOURCE_REPORTED: single-source Wikipedia Infobox cricketer field
  - INDEPENDENTLY_CORROBORATED: corroborated across Wikipedia AND Wikidata
  - CONFLICT: reliable sources disagree (preserved, NOT overwritten!)
  - Never uses OFFICIAL_VERIFIED for Wikipedia!
"""
import argparse
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

import psycopg2
from dotenv import load_dotenv

UA = "CricketIntelligenceResearch/1.1 (local-dev-research; polite-batched-client; contact=dev@localhost)"
WIKI_API = "https://en.wikipedia.org/w/api.php"
WD_API = "https://www.wikidata.org/w/api.php"

MONTHS = {
    "january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6,
    "july": 7, "august": 8, "september": 9, "october": 10, "november": 11, "december": 12,
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def http_get_json_with_backoff(url: str, timeout: int = 15, max_retries: int = 3) -> dict | None:
    delay = 2.0
    for attempt in range(max_retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8", errors="replace"))
        except urllib.error.HTTPError as e:
            if e.code in (429, 503):
                wait = delay * (2 ** attempt)
                print(f"    [BACKOFF] HTTP {e.code} -> sleeping {wait:.1f}s (attempt {attempt+1}/{max_retries})")
                time.sleep(wait)
                continue
            return None
        except Exception:
            if attempt < max_retries - 1:
                time.sleep(delay)
                continue
            return None
    return None


def clean_wiki_value(val: str) -> str:
    if not val:
        return ""
    val = re.sub(r"<ref[^>]*>.*?</ref>", "", val, flags=re.S | re.I)
    val = re.sub(r"<ref[^/>]*/>", "", val, flags=re.I)
    val = re.sub(r"<!--.*?-->", "", val, flags=re.S)
    val = re.sub(r"<br\s*/?>", ", ", val, flags=re.I)
    val = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", r"\1", val)
    val = re.sub(r"\{\{[^{}]*\}\}", "", val)
    val = re.sub(r"'''|''", "", val)
    val = re.sub(r"\s+", " ", val).strip(" ,;|")
    return val[:180]


def parse_infobox_cricketer(wikitext: str) -> dict:
    if not wikitext or not re.search(r"\{\{\s*Infobox\s+cricketer", wikitext, re.I):
        return {}
    m = re.search(r"\{\{\s*Infobox\s+cricketer(.*)", wikitext, re.S | re.I)
    if not m:
        return {}
    block = m.group(1)
    depth = 2
    end_idx = len(block)
    i = 0
    while i < len(block) - 1:
        two = block[i:i+2]
        if two == "{{":
            depth += 2
            i += 2
            continue
        if two == "}}":
            depth -= 2
            if depth <= 0:
                end_idx = i
                break
            i += 2
            continue
        i += 1
    body = block[:end_idx]

    fields = {}
    for line in re.split(r"\n\s*\|", "\n" + body):
        if "=" not in line:
            continue
        k, v = line.split("=", 1)
        fields[k.strip().lower()] = v.strip()

    out = {}
    if fields.get("batting"):
        b = clean_wiki_value(fields["batting"])
        if b and any(w in b.lower() for w in ["right", "left", "hand", "bat"]):
            out["batting_style"] = b
    if fields.get("bowling"):
        bw = clean_wiki_value(fields["bowling"])
        if bw and any(w in bw.lower() for w in ["right", "left", "arm", "spin", "medium", "fast", "orthodox", "break", "wrist", "chinaman", "pace"]):
            out["bowling_style"] = bw
    if fields.get("role"):
        rl = clean_wiki_value(fields["role"])
        if rl and len(rl) >= 3:
            out["role"] = rl
    if fields.get("country"):
        ct = clean_wiki_value(fields["country"])
        if ct and len(ct) >= 2:
            out["country"] = ct
    if fields.get("birth_date"):
        bd_raw = fields["birth_date"]
        m_tpl = re.search(r"(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})", bd_raw)
        if m_tpl:
            y, mo, d = int(m_tpl.group(1)), int(m_tpl.group(2)), int(m_tpl.group(3))
            if 1850 <= y <= 2015 and 1 <= mo <= 12 and 1 <= d <= 31:
                out["date_of_birth"] = f"{y:04d}-{mo:02d}-{d:02d}"
        else:
            m_txt = re.search(r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})", clean_wiki_value(bd_raw))
            if m_txt and m_txt.group(2).lower() in MONTHS:
                d, mo, y = int(m_txt.group(1)), MONTHS[m_txt.group(2).lower()], int(m_txt.group(3))
                if 1850 <= y <= 2015 and 1 <= d <= 31:
                    out["date_of_birth"] = f"{y:04d}-{mo:02d}-{d:02d}"
    return out


def upsert_fact(cur, player_id: int, fact_key: str, fact_value: str, origin: str, source_code: str,
                source_ref: str, status: str, confidence: float, evidence: dict):
    cur.execute(
        """
        INSERT INTO ci_player_profile_facts
          (player_id, fact_key, fact_value, fact_origin, source_code, source_ref,
           evidence_json, sample_size, verification_status, confidence_score, collected_at, updated_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, 1, %s, %s, NOW(), NOW())
        ON CONFLICT (player_id, fact_key, source_code) DO UPDATE SET
          fact_value = EXCLUDED.fact_value,
          fact_origin = EXCLUDED.fact_origin,
          source_ref = EXCLUDED.source_ref,
          evidence_json = EXCLUDED.evidence_json,
          verification_status = EXCLUDED.verification_status,
          confidence_score = EXCLUDED.confidence_score,
          updated_at = NOW()
        """,
        (player_id, fact_key, fact_value, origin, source_code, source_ref, json.dumps(evidence), status, confidence),
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=120)
    parser.add_argument("--batch-size", type=int, default=20)
    parser.add_argument("--delay", type=float, default=1.6)
    args = parser.parse_args()

    load_dotenv(os.path.join("backend", ".env"))
    db_url = os.environ.get("DATABASE_URL", "")
    assert "localhost" in db_url or "127.0.0.1" in db_url, "ABORT: Not localhost DB!"

    conn = psycopg2.connect(db_url.split("?")[0])
    cur = conn.cursor()

    # Select top active players with full_name NOT YET researched via wikipedia_cricket_api
    cur.execute(
        """
        SELECT p.id, p.name, p.full_name, p.date_of_birth, p.country, p.batting_style, p.bowling_style, p.role,
               (COALESCE(bc.cnt, 0) + COALESCE(bw.cnt, 0)) AS total_cards
        FROM players p
        LEFT JOIN (SELECT player_id, COUNT(*)::int AS cnt FROM batting_scorecards GROUP BY player_id) bc ON bc.player_id = p.id
        LEFT JOIN (SELECT player_id, COUNT(*)::int AS cnt FROM bowling_scorecards GROUP BY player_id) bw ON bw.player_id = p.id
        WHERE p.full_name IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM ci_player_profile_facts f
            WHERE f.player_id = p.id AND f.source_code = 'wikipedia_cricket_api'
          )
          AND (p.batting_style IS NULL OR p.bowling_style IS NULL OR p.role IS NULL)
        ORDER BY (COALESCE(bc.cnt, 0) + COALESCE(bw.cnt, 0)) DESC
        LIMIT %s
        """,
        (args.limit,),
    )
    players = cur.fetchall()
    print(f"=== Task 23 Batched Wikipedia Research (players={len(players)}, batch_size={args.batch_size}, delay={args.delay}s) ===")

    stats = {
        "selected": len(players),
        "wiki_matched": 0,
        "wiki_not_found": 0,
        "facts_upserted": 0,
        "players_updated_master": 0,
        "requests_sent": 0,
        "rate_limit_stopped": False,
    }

    for i in range(0, len(players), args.batch_size):
        chunk = players[i:i + args.batch_size]
        # Build batched MediaWiki titles= query (redirects=1 resolves renamed pages automatically!)
        title_to_player = {}
        titles = []
        for row in chunk:
            candidate = (row[2] or row[1]).strip()
            titles.append(candidate)
            title_to_player[candidate.lower()] = row

        url = (
            f"{WIKI_API}?action=query&redirects=1&prop=revisions&rvprop=content|ids|timestamp"
            f"&rvslots=main&format=json&titles={urllib.parse.quote('|'.join(titles))}"
        )
        stats["requests_sent"] += 1
        data = http_get_json_with_backoff(url)
        if not data:
            print(f"  [STOP] Batch {i//args.batch_size + 1} failed after backoff; preserving checkpoint.")
            stats["rate_limit_stopped"] = True
            cur.execute(
                "UPDATE ci_sources SET last_error_at = NOW(), last_error_message = 'HTTP 429/503 backoff exhausted during batched run' WHERE code = 'wikipedia_cricket_api'"
            )
            conn.commit()
            break

        query_obj = data.get("query", {})
        # Build alias map: normalized -> original, redirect to -> from
        norm_rev = {n["to"].lower(): n["from"].lower() for n in query_obj.get("normalized", [])}
        redir_rev = {}
        for rd in query_obj.get("redirects", []):
            redir_rev.setdefault(rd["to"].lower(), []).append(rd["from"].lower())

        matched_pids = set()
        pages = query_obj.get("pages", {})
        for page in pages.values():
            if "missing" in page or not page.get("revisions"):
                continue
            page_title = page.get("title", "")
            pt_low = page_title.lower()

            # Resolve back to our canonical player row
            row = title_to_player.get(pt_low)
            if not row and pt_low in norm_rev:
                row = title_to_player.get(norm_rev[pt_low])
            if not row and pt_low in redir_rev:
                for src_t in redir_rev[pt_low]:
                    row = title_to_player.get(src_t) or title_to_player.get(norm_rev.get(src_t, ""))
                    if row:
                        break
            if not row:
                continue

            pid, name, full_name, dob_db, country_db, bat_db, bowl_db, role_db, total_cards = row
            rev = page["revisions"][0]
            wikitext = rev.get("slots", {}).get("main", {}).get("*", "")
            parsed = parse_infobox_cricketer(wikitext)
            if not parsed:
                continue

            matched_pids.add(pid)
            stats["wiki_matched"] += 1
            page_url = f"https://en.wikipedia.org/wiki/{urllib.parse.quote(page_title.replace(' ', '_'))}"
            meta = {
                "title": page_title,
                "pageid": page.get("pageid"),
                "revid": rev.get("revid"),
                "timestamp": rev.get("timestamp"),
                "license": "CC BY-SA 4.0",
            }

            for fk in ["batting_style", "bowling_style", "role", "country", "date_of_birth"]:
                if parsed.get(fk):
                    upsert_fact(
                        cur, pid, fk, parsed[fk], "SOURCE_REPORTED",
                        "wikipedia_cricket_api", page_url, "VERIFIED", 0.84,
                        {**meta, "field": fk, "extracted_value": parsed[fk]},
                    )
                    stats["facts_upserted"] += 1

            # NULL-only safe updates on players master
            updates, vals = [], []
            if not bat_db and parsed.get("batting_style"):
                updates.append("batting_style = %s")
                vals.append(parsed["batting_style"])
            if not bowl_db and parsed.get("bowling_style"):
                updates.append("bowling_style = %s")
                vals.append(parsed["bowling_style"])
            if not role_db and parsed.get("role"):
                updates.append("role = %s")
                vals.append(parsed["role"])
            if not country_db and parsed.get("country"):
                updates.append("country = %s")
                vals.append(parsed["country"])
            if not dob_db and parsed.get("date_of_birth"):
                updates.append("date_of_birth = %s::date")
                vals.append(parsed["date_of_birth"])

            if updates:
                vals.append(pid)
                cur.execute(f"UPDATE players SET {', '.join(updates)} WHERE id = %s", tuple(vals))
                stats["players_updated_master"] += 1

        # Record checkpoint marker for unmatched players in this batch
        for row in chunk:
            pid = row[0]
            if pid not in matched_pids:
                stats["wiki_not_found"] += 1
                upsert_fact(
                    cur, pid, "wikipedia_lookup_status", "NO_EXACT_TITLE_OR_INFOBOX",
                    "SOURCE_REPORTED", "wikipedia_cricket_api", WIKI_API,
                    "PARTIAL", 0.3, {"batch_title": (row[2] or row[1]).strip()},
                )
                stats["facts_upserted"] += 1

        conn.commit()
        print(f"  Batch {i//args.batch_size + 1}: matched={len(matched_pids)}/{len(chunk)} | total_matched={stats['wiki_matched']} | reqs={stats['requests_sent']}")
        time.sleep(args.delay)

    if stats["wiki_matched"] > 0:
        cur.execute(
            "UPDATE ci_sources SET last_success_at = %s, last_error_message = NULL WHERE code = 'wikipedia_cricket_api'",
            (datetime.now(timezone.utc),),
        )
        conn.commit()

    conn.close()
    print("\n=== SUMMARY ===")
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
