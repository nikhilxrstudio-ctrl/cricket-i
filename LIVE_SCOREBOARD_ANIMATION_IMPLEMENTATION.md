# LIVE SCOREBOARD ANIMATION IMPLEMENTATION

- **Component:** `frontend/src/components/LiveEventBanner.tsx` supporting `FOUR`, `SIX`, `WICKET`, and `SCORE_UPDATE` banners with `motion-safe:animate-pulse` and `motion-reduce:animate-none` accessibility support.
- **Deduplication & Anti-Replay:** `MatchDetailsPage.tsx` and `LiveMatchCentrePage.tsx` track `lastScoreKeyRef` and `lastDeliveryKeyRef` so animations trigger **only** when a new delivery or score delta arrives after initial mount (never on page load/refresh), auto-clearing after `3000ms`.
