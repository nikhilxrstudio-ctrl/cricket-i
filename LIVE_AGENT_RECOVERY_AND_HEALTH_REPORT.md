# LIVE AGENT RECOVERY AND HEALTH REPORT

- **Single-Owner Protection:** `.scheduler.lock` with Windows `kernel32.OpenProcess` PID check prevents duplicate scheduler instances and cleans stale locks on restart.
- **Health Visibility (`/sources`):** `DataSourcesPage.tsx` displays `Monitored Matches`, `Confirmed Live`, `Completed Detected`, `Discovered Domains`, `Last Agent Run`, `GoogleLiveCricketSearchAgent` queue/live counts, `Ball-by-Ball` capability status, and `Last Discovery` timestamp.
