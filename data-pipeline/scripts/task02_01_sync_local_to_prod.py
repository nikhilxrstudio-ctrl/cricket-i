"""Task 02.01: Idempotent, zero-data-loss local-to-production PostgreSQL synchronization script.

SAFETY:
- NEVER runs unless PROD_DATABASE_URL is explicitly supplied via environment variable.
- NEVER prints or logs connection strings or passwords.
- Default mode is --dry-run (read-only schema & row count comparison).
- In --apply mode, uses strictly additive ON CONFLICT DO NOTHING inserts in parent-before-child order.
- NEVER runs DROP, TRUNCATE, DELETE, ALTER, or destructive resets.
"""
import os, sys, json, argparse
from datetime import datetime, timezone
import psycopg2
from psycopg2.extras import execute_values

LOCAL_URL = os.environ.get("LOCAL_DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/cricket_intelligence").split("?", 1)[0]
PROD_URL = os.environ.get("PROD_DATABASE_URL", "").split("?", 1)[0]

# Parent-before-child safe ordering (core + CI intelligence tables)
SYNC_ORDER = [
    "ci_sources",
    "players",
    "player_aliases",
    "provider_entity_maps",
    "ci_player_profile_facts",
    "ci_entity_external_facts",
    "ci_player_collection_queue",
    "ci_player_career_batting",
    "ci_player_career_bowling",
    "ci_player_fielding_stats",
    "ci_player_phase_stats",
    "ci_player_splits",
    "ci_player_recent_form",
    "ci_batter_bowler_matchups",
    "ci_prediction_feature_snapshots",
    "ci_player_performance_watermarks",
]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="Execute additive ON CONFLICT DO NOTHING sync (requires PROD_DATABASE_URL)")
    ap.add_argument("--batch-size", type=int, default=500)
    args = ap.parse_args()

    if not PROD_URL:
        print("BLOCKER: PROD_DATABASE_URL is not set in the environment. Refusing to guess production credentials.")
        sys.exit(2)

    if args.apply and os.environ.get("CONFIRM_PROD_BACKUP_VERIFIED") != "YES":
        print("SAFETY ABORT: Set CONFIRM_PROD_BACKUP_VERIFIED=YES only after verifying a fresh Neon Production backup.")
        sys.exit(3)

    lconn = psycopg2.connect(LOCAL_URL)
    pconn = psycopg2.connect(PROD_URL)
    lcur = lconn.cursor()
    pcur = pconn.cursor()

    report = {"captured_at": datetime.now(timezone.utc).isoformat(), "mode": "APPLY" if args.apply else "DRY_RUN", "tables": {}}
    for tbl in SYNC_ORDER:
        lcur.execute("SELECT to_regclass(%s)", (f"public.{tbl}",))
        if not lcur.fetchone()[0]:
            continue
        pcur.execute("SELECT to_regclass(%s)", (f"public.{tbl}",))
        prod_exists = bool(pcur.fetchone()[0])
        lcur.execute(f"SELECT COUNT(*) FROM {tbl}")
        lcnt = int(lcur.fetchone()[0])
        pcnt = None
        inserted = 0
        if prod_exists:
            pcur.execute(f"SELECT COUNT(*) FROM {tbl}")
            pcnt = int(pcur.fetchone()[0])
            if args.apply and lcnt > pcnt:
                lcur.execute(f"SELECT * FROM {tbl}")
                cols = [d[0] for d in lcur.description]
                col_sql = ", ".join(f'"{c}"' for c in cols)
                while True:
                    batch = lcur.fetchmany(args.batch_size)
                    if not batch:
                        break
                    execute_values(
                        pcur,
                        f"INSERT INTO {tbl} ({col_sql}) VALUES %s ON CONFLICT DO NOTHING",
                        batch,
                        page_size=args.batch_size,
                    )
                    inserted += max(0, pcur.rowcount)
                pconn.commit()
        report["tables"][tbl] = {"local_rows": lcnt, "prod_exists": prod_exists, "prod_before": pcnt, "inserted": inserted}
        print(f"  {tbl:36s} | local={lcnt:9,} | prod={str(pcnt):>9s} | inserted={inserted:,}")

    out_path = os.path.join("data", "reports", "production", "task02_01_production_performance_and_database_sync", "migration_execution_log.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    lconn.close()
    pconn.close()

if __name__ == "__main__":
    main()
