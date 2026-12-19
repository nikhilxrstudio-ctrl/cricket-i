"""Sync Local PostgreSQL database to Neon PROD PostgreSQL cleanly without duplicates.

Usage:
  NEON_DATABASE_URL="postgresql://..." NEON_HOSTADDR="3.147.219.177" python data-pipeline/scripts/sync_local_to_prod.py
"""
import argparse
import io
import os
import re
import time
from collections import defaultdict, deque
from pathlib import Path

import psycopg2
from dotenv import load_dotenv


def get_topological_tables(cur) -> list[str]:
    cur.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
    tables = sorted(r[0] for r in cur.fetchall())

    cur.execute(
        """
        SELECT conrelid::regclass::text AS child,
               confrelid::regclass::text AS parent
        FROM pg_constraint
        WHERE contype = 'f'
          AND connamespace = 'public'::regnamespace
        """
    )
    deps: dict[str, set[str]] = defaultdict(set)
    children: dict[str, set[str]] = defaultdict(set)
    for child, parent in cur.fetchall():
        c = child.split(".")[-1].strip('"')
        p = parent.split(".")[-1].strip('"')
        if c != p:
            deps[c].add(p)
            children[p].add(c)

    in_deg = {t: len(deps[t]) for t in tables}
    q = deque(sorted(t for t in tables if in_deg[t] == 0))
    ordered: list[str] = []
    while q:
        t = q.popleft()
        ordered.append(t)
        for ch in sorted(children[t]):
            in_deg[ch] -= 1
            if in_deg[ch] == 0:
                q.append(ch)
    for t in tables:
        if t not in ordered:
            ordered.append(t)
    return ordered


def get_columns(cur, table: str) -> list[str]:
    cur.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = %s
        ORDER BY ordinal_position
        """,
        (table,),
    )
    return [r[0] for r in cur.fetchall()]


def copy_table(lcur, ncur, table: str, deliveries_since: str) -> int:
    cols = get_columns(lcur, table)
    col_list = ", ".join(f'"{c}"' for c in cols)
    buf = io.StringIO()
    if table == "match_deliveries":
        select_cols = ", ".join(f'd."{c}"' for c in cols)
        sql = (
            f"COPY (SELECT {select_cols} FROM match_deliveries d "
            f"JOIN matches m ON m.id = d.match_id "
            f"WHERE m.match_date >= '{deliveries_since}') TO STDOUT WITH CSV"
        )
    else:
        sql = f'COPY "{table}" ({col_list}) TO STDOUT WITH CSV'
    lcur.copy_expert(sql, buf)
    data = buf.getvalue()
    if not data:
        return 0
    buf.seek(0)
    ncur.execute(f'TRUNCATE TABLE "{table}" RESTART IDENTITY CASCADE')
    ncur.copy_expert(f'COPY "{table}" ({col_list}) FROM STDIN WITH CSV', buf)
    ncur.execute(f'SELECT COUNT(*) FROM "{table}"')
    return ncur.fetchone()[0]


def reset_sequences(ncur, tables: list[str]) -> None:
    for t in tables:
        ncur.execute(
            """
            SELECT column_name, pg_get_serial_sequence(%s, column_name)
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = %s
            """,
            (f'public."{t}"', t),
        )
        for col, seq in ncur.fetchall():
            if seq:
                ncur.execute(
                    f'SELECT setval(%s, COALESCE((SELECT MAX("{col}") FROM "{t}"), 1), true)',
                    (seq,),
                )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--deliveries-since", default="2026-09-01")
    parser.add_argument("--start-from", default="")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[2]
    load_dotenv(repo_root / "backend" / ".env")
    local_url = re.sub(r"\?schema=[^&]+", "", os.environ["DATABASE_URL"])
    neon_url = os.environ["NEON_DATABASE_URL"]
    neon_hostaddr = os.environ.get("NEON_HOSTADDR", "").strip()

    lconn = psycopg2.connect(local_url)
    nconn_kwargs = {"hostaddr": neon_hostaddr} if neon_hostaddr else {}
    nconn = psycopg2.connect(neon_url, **nconn_kwargs)
    nconn.autocommit = False

    lcur = lconn.cursor()
    ncur = nconn.cursor()

    tables = get_topological_tables(lcur)
    neon_tables = set(get_topological_tables(ncur))
    tables = [t for t in tables if t in neon_tables]

    if not args.start_from:
        print(f"Syncing {len(tables)} tables to Neon PROD (deliveries >= {args.deliveries_since})...")
        truncate_list = ", ".join(f'"{t}"' for t in reversed(tables))
        ncur.execute(f"TRUNCATE TABLE {truncate_list} RESTART IDENTITY CASCADE")
        nconn.commit()
    else:
        idx = tables.index(args.start_from)
        print(f"Resuming sync from {args.start_from} ({len(tables) - idx} tables remaining)...")

    t0 = time.time()
    started = not bool(args.start_from)
    for t in tables:
        if not started:
            if t == args.start_from:
                started = True
            else:
                continue
        st = time.time()
        cnt = copy_table(lcur, ncur, t, args.deliveries_since)
        nconn.commit()
        print(f"  {t:32s} -> {cnt:8d} rows ({time.time() - st:.1f}s)", flush=True)

    reset_sequences(ncur, tables)
    nconn.commit()

    nconn.autocommit = True
    ncur.execute("ANALYZE;")
    ncur.execute("SELECT pg_size_pretty(pg_database_size(current_database()))")
    size_str = ncur.fetchone()[0]
    ncur.execute("SELECT MIN(match_date), MAX(match_date), COUNT(*) FROM matches")
    m_min, m_max, m_cnt = ncur.fetchone()
    print(f"\nDONE in {time.time() - t0:.1f}s!")
    print(f"NEON PROD size: {size_str}")
    print(f"NEON PROD matches: {m_cnt} ({m_min} to {m_max})")

    lconn.close()
    nconn.close()


if __name__ == "__main__":
    main()
