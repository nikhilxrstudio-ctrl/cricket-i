import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

env_db = ""
with open(REPO_ROOT / "backend" / ".env", "r", encoding="utf-8") as f:
    for line in f:
        s = line.strip()
        if s.startswith("DATABASE_URL="):
            val = s.split("=", 1)[1].strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
                val = val[1:-1]
            env_db = val

host_match = re.search(r"@([^:/?]+)", env_db)
host = host_match.group(1) if host_match else "UNKNOWN"
print("LOCAL_DB_HOST_CHECK:", host, "is_local=", host in ("localhost", "127.0.0.1"))
assert host in ("localhost", "127.0.0.1"), "REFUSING: DATABASE_URL is not localhost!"

from common.database import get_connection

counts = {}
with get_connection() as conn:
    cur = conn.cursor()
    cur.execute(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
    )
    tables = [r["table_name"] for r in cur.fetchall()]
    for t in tables:
        cur.execute(f'SELECT COUNT(*) AS cnt FROM "{t}"')
        counts[t] = int(cur.fetchone()["cnt"])

backup = {
    "generatedAt": datetime.now(timezone.utc).isoformat(),
    "dbHost": host,
    "tableCount": len(tables),
    "tableCounts": counts,
}
out_path = REPO_ROOT / "data" / "reports" / "task13_pre_migration_db_counts.json"
out_path.parent.mkdir(parents=True, exist_ok=True)
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(backup, f, indent=2)

print("PUBLIC_TABLES_COUNT:", len(tables))
for k in [
    "matches",
    "players",
    "match_weather",
    "pitch_reports",
    "cricket_news_items",
    "cricket_news_match_links",
    "match_predictions",
    "prediction_evaluations",
    "prediction_model_versions",
    "ai_raw_evidence",
    "ai_verified_facts",
]:
    if k in counts:
        print(f"  {k}: {counts[k]}")
    else:
        print(f"  {k}: (not created yet)")
