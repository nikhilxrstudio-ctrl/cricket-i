# NESTJS WEBSOCKET AUTOMATIC PUBLISHING REPORT

- **Gateway:** `LiveMatchesGateway` (`@WebSocketGateway({ namespace: '/live' })`).
- **Outbox Watcher:** `LiveMatchesService.ensureDbOutboxWatcher()` polls `match_deliveries.id`, `live_match_snapshots.id`, and `matches.providerUpdatedAt` every `3s` when clients are connected and emits `match:delivery`, `match:boundary`, `match:wicket`, `match:score_updated`, and `live:global_update` automatically after DB commit.
