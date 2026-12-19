# AUTOMATIC WEBSOCKET EVENT PUBLISHING REPORT

- **Direct DB-Outbox Watcher (`LiveMatchesService.ensureDbOutboxWatcher()`):** Runs every `3s` while Socket.IO or SSE clients are connected, watching `match_deliveries.id`, `live_match_snapshots.id`, and `matches.providerUpdatedAt`.
- **Zero Manual `/notify` Required:** Any PostgreSQL commit by the Python agent automatically emits `match:score_updated`, `match:delivery`, `match:boundary`, `match:wicket`, or `live:global_update` over `/live`.
