import os
from pathlib import Path
from contextlib import contextmanager
from urllib.parse import urlparse, parse_qs, urlencode, urlunparse
import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ENV = REPO_ROOT / "backend" / ".env"
PIPELINE_ENV = REPO_ROOT / "data-pipeline" / ".env"

if BACKEND_ENV.exists():
    load_dotenv(BACKEND_ENV)
if PIPELINE_ENV.exists():
    load_dotenv(PIPELINE_ENV, override=True)


def get_database_url() -> str:
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL is not configured in backend/.env")
    parsed = urlparse(url)
    qs = parse_qs(parsed.query)
    qs.pop("schema", None)
    clean_query = urlencode(qs, doseq=True)
    return urlunparse(parsed._replace(query=clean_query))


@contextmanager
def get_connection():
    conn = psycopg2.connect(get_database_url(), cursor_factory=RealDictCursor)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
