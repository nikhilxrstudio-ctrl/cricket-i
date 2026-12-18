# Data Ingestion Pipeline

## Cricsheet (`scripts/import_cricsheet.py`)

1. Downloads `https://cricsheet.org/downloads/all_json.zip` with retry and progress tracking (skips re-download if a valid local ZIP exists unless `--force-download` is passed).
2. Extracts JSON files into `data/raw/cricsheet/json/` and records `download_manifest.json` with the actual match count in the archive.
3. Filters matches within `--days-back` (default `365`).
4. Parses deliveries, handling wides and no-balls accurately (`is_legal_delivery` and `legal_ball_number`).
5. Inserts matches idempotently inside per-match transactions, skipping existing `(source_id, external_match_id)` records.
6. Generates derived scorecards, match statistics, data quality logs, and a JSON report in `data/reports/`.
7. Optionally enriches venue coordinates and historical weather via Open-Meteo (disabled when `DEPLOYMENT_MODE=commercial` or `--skip-weather` is passed).
