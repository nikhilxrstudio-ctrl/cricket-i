"""CLI entrypoint to download and extract the official Cricsheet all_json.zip archive."""

import argparse
import json
import os
import sys
from pathlib import Path

from dotenv import load_dotenv

PIPELINE_ROOT = Path(__file__).resolve().parent.parent
PROJECT_ROOT = PIPELINE_ROOT.parent
sys.path.insert(0, str(PIPELINE_ROOT))

from download.cricsheet_downloader import DEFAULT_CRICSHEET_URL, ensure_cricsheet_data  # noqa: E402


def main() -> None:
    load_dotenv(PROJECT_ROOT / "backend" / ".env")
    parser = argparse.ArgumentParser(description="Download and extract Cricsheet JSON archive")
    parser.add_argument("--force-download", action="store_true", help="Re-download even if a valid local ZIP exists")
    parser.add_argument("--force-extract", action="store_true", help="Re-extract JSON files")
    args = parser.parse_args()

    raw_dir = (PROJECT_ROOT / "data" / "raw" / "cricsheet").resolve()
    url = os.getenv("CRICSHEET_ALL_JSON_URL", DEFAULT_CRICSHEET_URL)
    manifest = ensure_cricsheet_data(
        raw_dir=raw_dir,
        url=url,
        force_download=args.force_download,
        force_extract=args.force_extract,
    )
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
