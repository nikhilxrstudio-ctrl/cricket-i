# Database Schema

Defined in `backend/prisma/schema.prisma` using PostgreSQL and Prisma ORM.

## Core Entities (18 Tables)

1. `data_sources` — Provider registry, license metadata, and last sync timestamp.
2. `competitions` — Tournaments/series scoped by `source_id`, name, and gender.
3. `seasons` — Season labels per competition.
4. `teams` — Normalized teams with gender and source reference.
5. `players` — Players keyed by `cricsheet_registry_id` (UUID) when available.
6. `player_team_history` — Tracks which teams/competitions/seasons a player appeared in.
7. `venues` — Stadiums with city, country, and optional geocoded coordinates.
8. `matches` — Match metadata, toss, outcome, format, and `raw_archive_path`.
9. `match_innings` — Innings totals, wickets, legal balls, overs, and extras.
10. `match_deliveries` — Ball-by-ball records preserving wides, no-balls, byes, leg-byes, legal ball number, and dismissals.
11. `batting_scorecards` — Derived innings batting cards.
12. `bowling_scorecards` — Derived innings bowling cards (excluding non-bowler dismissals and byes/leg-byes from runs conceded).
13. `match_lineups` — Playing XI / squad per match.
14. `match_weather` — External historical weather from Open-Meteo (when enabled).
15. `player_match_statistics` — Per-match player summary.
16. `team_match_statistics` — Per-match team summary.
17. `data_import_jobs` — Ingestion job audit trail and counts.
18. `data_quality_logs` — Validation warnings and errors per job/match.
