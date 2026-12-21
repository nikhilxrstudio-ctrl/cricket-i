"""Safe, strictly additive sync of missing enrichments, AI evidence, and 19 newer matches to Neon PROD.

SAFETY GUARANTEES:
- ZERO DELETE / TRUNCATE / DROP statements.
- Enrichment UPDATEs only fill NULL columns (never overwrite existing PROD values).
- All INSERTs use ON CONFLICT DO NOTHING (zero risk to existing PROD rows).
- Does NOT touch match_deliveries (keeps Neon PROD well under 512 MB Free Tier).
- Never prints DB credentials.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor, execute_values

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection as get_local_conn


def insert_new_rows(lcur, ncur, table: str, id_col: str = "id", where_sql: str = "") -> int:
    lcur.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = %s
        ORDER BY ordinal_position
        """,
        (table,),
    )
    cols = [r["column_name"] for r in lcur.fetchall()]
    col_sql = ", ".join(f'"{c}"' for c in cols)

    if id_col:
        ncur.execute(f'SELECT "{id_col}" FROM "{table}"')
        existing_ids = {r[id_col] for r in ncur.fetchall()}
    else:
        existing_ids = set()

    q = f'SELECT {col_sql} FROM "{table}"' + (f" WHERE {where_sql}" if where_sql else "")
    lcur.execute(q)
    rows = lcur.fetchall()
    to_ins = []
    for r in rows:
        if id_col and r[id_col] in existing_ids:
            continue
        vals = []
        for c in cols:
            v = r[c]
            if isinstance(v, (dict, list)):
                v = json.dumps(v, default=str)
            vals.append(v)
        to_ins.append(tuple(vals))

    if not to_ins:
        return 0

    execute_values(
        ncur,
        f'INSERT INTO "{table}" ({col_sql}) VALUES %s ON CONFLICT DO NOTHING',
        to_ins,
        page_size=500,
    )
    return len(to_ins)


def main() -> None:
    neon_url = os.environ.get("NEON_DATABASE_URL", "").strip()
    neon_hostaddr = os.environ.get("NEON_HOSTADDR", "3.147.219.177").strip()
    if not neon_url:
        print("ERROR: NEON_DATABASE_URL not set")
        sys.exit(2)

    with get_local_conn() as lconn, psycopg2.connect(
        neon_url, hostaddr=neon_hostaddr, cursor_factory=RealDictCursor, connect_timeout=15
    ) as nconn:
        lcur = lconn.cursor()
        ncur = nconn.cursor()

        # 1. NULL-only enrichment updates via fast batched VALUES
        # teams.country
        lcur.execute("SELECT id, country FROM teams WHERE country IS NOT NULL")
        t_rows = [(r["id"], r["country"]) for r in lcur.fetchall()]
        if t_rows:
            execute_values(
                ncur,
                """
                UPDATE teams AS t SET country = v.country
                FROM (VALUES %s) AS v(id, country)
                WHERE t.id = v.id::int AND t.country IS NULL
                """,
                t_rows,
                page_size=500,
            )
        print(f"teams.country checked: {len(t_rows)}")

        # venues.country
        lcur.execute("SELECT id, country FROM venues WHERE country IS NOT NULL")
        v_rows = [(r["id"], r["country"]) for r in lcur.fetchall()]
        if v_rows:
            execute_values(
                ncur,
                """
                UPDATE venues AS ve SET country = v.country
                FROM (VALUES %s) AS v(id, country)
                WHERE ve.id = v.id::int AND ve.country IS NULL
                """,
                v_rows,
                page_size=500,
            )
        print(f"venues.country checked: {len(v_rows)}")

        # players NULL-only enrichment (full_name, date_of_birth, country, bowling_style, role)
        lcur.execute(
            """
            SELECT id, full_name, date_of_birth, country, bowling_style, role
            FROM players
            WHERE full_name IS NOT NULL OR date_of_birth IS NOT NULL
               OR country IS NOT NULL OR bowling_style IS NOT NULL OR role IS NOT NULL
            """
        )
        p_rows = [
            (r["id"], r["full_name"], r["date_of_birth"], r["country"], r["bowling_style"], r["role"])
            for r in lcur.fetchall()
        ]
        if p_rows:
            execute_values(
                ncur,
                """
                UPDATE players AS p SET
                  full_name = COALESCE(p.full_name, v.full_name),
                  date_of_birth = COALESCE(p.date_of_birth, v.dob::date),
                  country = COALESCE(p.country, v.country),
                  bowling_style = COALESCE(p.bowling_style, v.bowling_style),
                  role = COALESCE(p.role, v.role)
                FROM (VALUES %s) AS v(id, full_name, dob, country, bowling_style, role)
                WHERE p.id = v.id::int
                """,
                p_rows,
                page_size=500,
            )
        print(f"players enrichments checked: {len(p_rows)}")
        nconn.commit()

        # 2. Purely additive inserts for missing parent/entity/AI tables
        for tbl in [
            "competitions",
            "seasons",
            "players",
            "matches",
            "provider_entity_maps",
            "ai_raw_evidence",
            "ai_verified_facts",
            "ai_intelligence_audit_logs",
        ]:
            ins = insert_new_rows(lcur, ncur, tbl, id_col="id")
            nconn.commit()
            print(f"{tbl}: inserted_attempts={ins}")

        # 3. Child rows ONLY for the newly added matches (super fast, zero full-table scan!)
        ncur.execute("SELECT id FROM matches")
        # Find local matches that had NO rows in Neon before, or simply compare match_innings count
        lcur.execute("SELECT MAX(id) AS mx FROM matches")
        ncur.execute("SELECT COUNT(*) AS c FROM match_innings")
        print(f"Neon match_innings before child sync: {ncur.fetchone()['c']}")
        lcur.execute(
            """
            SELECT id FROM matches
            ORDER BY id DESC
            LIMIT 50
            """
        )
        recent_mids = [int(r["id"]) for r in lcur.fetchall()]
        mid_list = ",".join(str(m) for m in recent_mids)
        for child_tbl in [
            "match_innings",
            "match_lineups",
            "batting_scorecards",
            "bowling_scorecards",
            "player_match_statistics",
            "team_match_statistics",
            "prediction_evaluations",
        ]:
            ins = insert_new_rows(lcur, ncur, child_tbl, id_col="id", where_sql=f"match_id IN ({mid_list})")
            nconn.commit()
            print(f"{child_tbl} (recent 50 matches): inserted_attempts={ins}")

        # 4. Final Neon verification counts + size
        print("\n--- NEON PROD AFTER SAFE SYNC ---")
        for q, lbl in [
            ("SELECT pg_size_pretty(pg_database_size(current_database())) AS c", "DB size"),
            ("SELECT COUNT(DISTINCT id) AS c FROM matches", "matches"),
            ("SELECT COUNT(*) AS c FROM players", "players"),
            ("SELECT COUNT(full_name) AS c FROM players", "players.full_name"),
            ("SELECT COUNT(date_of_birth) AS c FROM players", "players.date_of_birth"),
            ("SELECT COUNT(country) AS c FROM teams", "teams.country"),
            ("SELECT COUNT(country) AS c FROM venues", "venues.country"),
            ("SELECT COUNT(*) AS c FROM provider_entity_maps", "provider_entity_maps"),
            ("SELECT COUNT(*) AS c FROM ai_raw_evidence", "ai_raw_evidence"),
            ("SELECT COUNT(*) AS c FROM ai_verified_facts", "ai_verified_facts"),
            ("SELECT COUNT(*) AS c FROM ai_intelligence_audit_logs", "ai_intelligence_audit_logs"),
        ]:
            ncur.execute(q)
            print(f"  {lbl:28s}: {ncur.fetchone()['c']}")


if __name__ == "__main__":
    main()
