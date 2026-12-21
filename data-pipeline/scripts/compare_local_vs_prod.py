"""Read-only comparison of Local PostgreSQL vs Neon PROD table row counts and key gaps."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection


def get_counts(cur) -> dict[str, int]:
    cur.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")
    out: dict[str, int] = {}
    for r in cur.fetchall():
        t = r["tablename"]
        cur.execute(f'SELECT COUNT(*) AS cnt FROM "{t}"')
        out[t] = int(cur.fetchone()["cnt"])
    return out


def main() -> None:
    neon_url = os.environ.get("NEON_DATABASE_URL", "").strip()
    neon_hostaddr = os.environ.get("NEON_HOSTADDR", "3.147.219.177").strip()
    if not neon_url:
        print("ERROR: NEON_DATABASE_URL not set")
        sys.exit(2)

    with get_connection() as lconn, psycopg2.connect(
        neon_url, hostaddr=neon_hostaddr, cursor_factory=RealDictCursor, connect_timeout=15
    ) as nconn:
        lcur = lconn.cursor()
        ncur = nconn.cursor()
        lc = get_counts(lcur)
        nc = get_counts(ncur)

        # Also check DB sizes
        lcur.execute("SELECT pg_size_pretty(pg_database_size(current_database())) AS sz")
        lsz = lcur.fetchone()["sz"]
        ncur.execute("SELECT pg_size_pretty(pg_database_size(current_database())) AS sz")
        nsz = ncur.fetchone()["sz"]

        print(f"DB SIZE -> LOCAL: {lsz} | NEON PROD: {nsz}")
        print(f"{'TABLE':34s} | {'LOCAL':>10s} | {'PROD':>10s} | {'DIFF (L-P)':>12s}")
        print("-" * 76)
        for t in sorted(set(lc) | set(nc)):
            l = lc.get(t, -1)
            n = nc.get(t, -1)
            diff = f"{l - n:+d}" if (l >= 0 and n >= 0) else "MISSING"
            if l != n:
                print(f"{t:34s} | {l:>10} | {n:>10} | {diff:>12s}")

        # Check specific data coverage in players/venues/teams
        print("\n--- ENTITY ENRICHMENT COVERAGE ---")
        for q, label in [
            ("SELECT COUNT(country) AS c FROM teams", "teams.country"),
            ("SELECT COUNT(country) AS c FROM venues", "venues.country"),
            ("SELECT COUNT(full_name) AS c FROM players", "players.full_name"),
            ("SELECT COUNT(date_of_birth) AS c FROM players", "players.date_of_birth"),
            ("SELECT COUNT(DISTINCT id) AS c FROM matches WHERE lifecycle_status = 'SCHEDULED'", "matches SCHEDULED"),
        ]:
            lcur.execute(q)
            lv = lcur.fetchone()["c"]
            ncur.execute(q)
            nv = ncur.fetchone()["c"]
            print(f"  {label:28s} | LOCAL={lv:>8} | PROD={nv:>8} | DIFF={lv-nv:+d}")

        # Check Neon match_deliveries date range
        ncur.execute("SELECT MIN(m.match_date) AS mn, MAX(m.match_date) AS mx FROM match_deliveries d JOIN matches m ON m.id = d.match_id")
        nr = ncur.fetchone()
        print(f"\nNEON match_deliveries date range: {nr['mn']} -> {nr['mx']}")


if __name__ == "__main__":
    main()
