"""Autonomous CricketLiveIntelligenceAgent orchestrating start-time monitoring, multi-source fallback, validation, and reconciliation."""
import json
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from common.sync_logger import finish_job_run, start_job_run
from live_agent.live_data_validator import apply_validated_outcome, reconcile_duplicate_scheduled_matches
from live_agent.match_start_monitor import get_monitored_matches, summarize_tiers
from live_agent.provider_fallback_manager import collect_for_monitored_match, fetch_cricketdata_snapshot

REPO_ROOT = Path(__file__).resolve().parents[2]
AGENT_STATE_PATH = REPO_ROOT / "data" / "reports" / "live_agent_state.json"


def _notify_backend_sse(match_id: int, event_kind: str = "SCORE_UPDATE") -> None:
    try:
        data = json.dumps({"matchId": match_id, "eventKind": event_kind}).encode("utf-8")
        req = urllib.request.Request(
            "http://localhost:3001/api/live-matches/notify",
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=2).close()
    except Exception:
        pass


def run_agent_cycle(enable_web_discovery: bool = True, active_only: bool = False) -> dict[str, Any]:
    started = time.time()
    now_iso = datetime.now(timezone.utc).isoformat()
    cd_items, cd_status = fetch_cricketdata_snapshot()

    with get_connection() as conn:
        job_label = "cricket_live_fast_sync" if active_only else "cricket_live_intelligence_agent"
        run_id = start_job_run(conn, job_label)
        try:
            duplicates_removed = 0 if active_only else reconcile_duplicate_scheduled_matches(conn)
            monitored = get_monitored_matches(conn)
            tier_counts = summarize_tiers(monitored)

            updates: list[dict[str, Any]] = []
            errors: list[str] = []
            live_count = 0
            completed_detected = 0

            for m in monitored:
                if active_only:
                    if m.tier not in ("ACTIVE_LIVE", "START_WINDOW_ACTIVE"):
                        continue
                elif m.tier == "PRE_MATCH_FAR":
                    continue
                try:
                    outcome = collect_for_monitored_match(
                        m, cd_items, enable_web_discovery=enable_web_discovery
                    )
                    if outcome is not None:
                        res = apply_validated_outcome(conn, m, outcome)
                        updates.append(res)
                        if outcome.is_live:
                            live_count += 1
                            _notify_backend_sse(m.id, "SCORE_UPDATE")
                        if outcome.lifecycle_status in ("COMPLETED_PENDING_DETAILS", "FINALIZED"):
                            completed_detected += 1
                            _notify_backend_sse(m.id, "FINALIZED")
                except Exception as exc:
                    errors.append(f"match {m.id}: {exc}")

            duration_ms = int((time.time() - started) * 1000)
            summary = {
                "agent": "CricketLiveIntelligenceAgent",
                "lastRunAt": now_iso,
                "durationMs": duration_ms,
                "cricketDataStatus": cd_status,
                "monitoredTotal": len(monitored),
                "tierCounts": tier_counts,
                "duplicatesCleaned": duplicates_removed,
                "matchesUpdated": len(updates),
                "confirmedLive": live_count,
                "completedDetected": completed_detected,
                "updates": updates,
                "errors": errors,
                "monitoredPreview": [
                    {
                        "id": m.id,
                        "matchDate": m.match_date.isoformat(),
                        "match": f"{m.team1_name} vs {m.team2_name}",
                        "competition": m.competition_name,
                        "lifecycleStatus": m.lifecycle_status,
                        "tier": m.tier,
                        "recommendedIntervalSec": m.recommended_interval_sec,
                        "minutesFromStart": m.minutes_from_start,
                    }
                    for m in monitored[:25]
                ],
            }

            AGENT_STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
            AGENT_STATE_PATH.write_text(json.dumps(summary, indent=2), encoding="utf-8")

            finish_job_run(
                conn,
                run_id,
                "SUCCESS" if not errors else "PARTIAL",
                duration_ms,
                records_fetched=len(monitored),
                records_updated=len(updates),
                failed_count=len(errors),
                details={
                    "tierCounts": tier_counts,
                    "completedDetected": completed_detected,
                    "confirmedLive": live_count,
                    "duplicatesCleaned": duplicates_removed,
                },
            )
            return summary
        except Exception as exc:
            duration_ms = int((time.time() - started) * 1000)
            finish_job_run(conn, run_id, "FAILED", duration_ms, error_message=str(exc))
            raise


def run_active_live_fast_cycle() -> dict[str, Any]:
    return run_agent_cycle(enable_web_discovery=True, active_only=True)


if __name__ == "__main__":
    print(json.dumps(run_agent_cycle(), indent=2))
