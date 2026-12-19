# HISTORICAL DATA 2001–2026 AUDIT & IMPORT REPORT (Task 15)

**Date:** 2026-12-18

## 1. Full 2001–2026 Expansion Summary
- **Before Expansion:** `2,789` matches (`2,774` Cricsheet + `15` TheSportsDB), `1,152,695` deliveries.
- **Full Cricsheet Archive Import (`import_cricsheet.py --days-back 9500 --skip-weather`):**
  - Discovered: `23,621` JSON files (`2001–2026`)
  - Imported across batches: `23,621` Cricsheet matches (`0` failures, `5,274` duplicates skipped on final pass)
- **Current PostgreSQL State:**
  - **Total Matches:** `23,636` (`23,621` Cricsheet `FULL` + `15` TheSportsDB `SCHEDULED`)
  - **Date Range:** `2001-12-19` to `2026-12-26`
  - **Total Deliveries:** `11,882,699`
  - **Year-by-Year Matches:** `2001: 1`, `2002: 5`, `2003: 140`, `2004: 96`, `2005: 95`, `2006: 168`, `2007: 222`, `2008: 221`, `2009: 271`, `2010: 288`, `2011: 292`, `2012: 431`, `2013: 526`, `2014: 863`, `2015: 883`, `2016: 1,032`, `2017: 1,075`, `2018: 1,310`, `2019: 1,652`, `2020: 728`, `2021: 1,640`, `2022: 2,012`, `2023: 2,009`, `2024: 2,441`, `2025: 2,546`, `2026: 2,689`
