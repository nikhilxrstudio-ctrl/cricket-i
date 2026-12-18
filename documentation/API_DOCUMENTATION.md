# REST API Documentation

Base prefix: `/api`

- `GET /api/health` — Database and service health check.
- `GET /api/dashboard/overview` — Aggregate counts (matches, teams, players, venues, deliveries) and format/competition breakdowns.
- `GET /api/matches` — Paginated, filterable match list (`startDate`, `endDate`, `format`, `competitionId`, `teamId`, `venueId`).
- `GET /api/matches/:id` — Full match details including toss, venue, weather, and scorecards.
- `GET /api/matches/:id/innings` — Innings summaries with batting and bowling scorecards.
- `GET /api/matches/:id/deliveries` — Delivery-level records (filterable by `inningsNumber` and `overNumber`).
- `GET /api/players` — Searchable, paginated player directory.
- `GET /api/players/:id/statistics` — Career batting/bowling aggregates from real delivery/scorecard records.
- `GET /api/analytics/player-vs-player` — Batter vs Bowler head-to-head stats and supporting deliveries.
- `GET /api/analytics/over-by-over` — Over-by-over breakdown for a match innings.
- `GET /api/venues` — Stadium list and aggregate match counts.
- `GET /api/data-sources` — Configured providers, licenses, and sync status.
- `GET /api/data-import/status` — Recent import jobs and data quality summary.
