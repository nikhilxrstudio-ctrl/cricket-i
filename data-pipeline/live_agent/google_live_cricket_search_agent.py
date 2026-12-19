"""Dedicated GoogleLiveCricketSearchAgent: Live Match Discovery, Source Mapping & Continuous Monitoring.

Strictly separated from News Intelligence (injuries, previews, squad articles).
"""
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common.database import get_connection
from common.sync_logger import finish_job_run, start_job_run
from live_agent.live_data_validator import apply_validated_outcome
from live_agent.match_start_monitor import get_monitored_matches
from live_agent.provider_fallback_manager import collect_for_monitored_match, fetch_cricketdata_snapshot

REPO_ROOT = Path(__file__).resolve().parents[2]
SEARCH_AGENT_STATE_PATH = REPO_ROOT / "data" / "reports" / "google_live_search_agent_state.json"

SUPPORTED_LIVE_FORMATS = ("ODI", "T20", "T20I", "TEST", "IPL", "BBL", "ILT20", "WOMEN")


class GoogleLiveCricketSearchAgent:
    """Autonomous agent for discovering live cricket matches and monitoring permitted score sources."""

    def __init__(self) -> None:
        self.state_path = SEARCH_AGENT_STATE_PATH

    def run_discovery_and_monitor_cycle(self) -> dict[str, Any]:
        started = time.time()
        now_utc = datetime.now(timezone.utc)
        now_iso = now_utc.isoformat()

        cd_items, cd_status = fetch_cricketdata_snapshot()

        with get_connection() as conn:
            run_id = start_job_run(conn, "google_live_cricket_search_agent")
            try:
                monitored = get_monitored_matches(conn)
                candidates = [
                    m for m in monitored if m.tier in ("ACTIVE_LIVE", "START_WINDOW_ACTIVE", "PRE_MATCH_IMMINENT")
                ]

                queue_entries: list[dict[str, Any]] = []
                updates: list[dict[str, Any]] = []
                errors: list[str] = []
                live_count = 0
                completed_count = 0

                for m in candidates:
                    entry: dict[str, Any] = {
                        "matchId": m.id,
                        "match": f"{m.team1_name} vs {m.team2_name}",
                        "format": m.format,
                        "competition": m.competition_name,
                        "tier": m.tier,
                        "lifecycleStatus": m.lifecycle_status,
                        "sourceCode": m.source_code or "thesportsdb",
                        "capabilities": {
                            "scoreSnapshots": True,
                            "ballByBall": cd_status == "SUCCESS",
                            "playerStats": cd_status == "SUCCESS",
                        },
                        "lastCheckedAt": now_iso,
                    }
                    try:
                        outcome = collect_for_monitored_match(m, cd_items, enable_web_discovery=True)
                        if outcome is not None:
                            res = apply_validated_outcome(conn, m, outcome)
                            updates.append(res)
                            entry["lifecycleStatus"] = res["lifecycle_status"]
                            entry["activeSource"] = outcome.source_name
                            entry["lastScoreUpdateAt"] = now_iso
                            if outcome.is_live:
                                live_count += 1
                            if outcome.lifecycle_status in ("COMPLETED_PENDING_DETAILS", "FINALIZED"):
                                completed_count += 1
                    except Exception as exc:
                        err_msg = f"match {m.id}: {exc}"
                        errors.append(err_msg)
                        entry["error"] = str(exc)

                    queue_entries.append(entry)

                duration_ms = int((time.time() - started) * 1000)
                state_payload = {
                    "agent": "GoogleLiveCricketSearchAgent",
                    "separationPolicy": "Live score & match discovery only (strictly separated from News Intelligence)",
                    "lastDiscoveryAt": now_iso,
                    "durationMs": duration_ms,
                    "supportedFormats": list(SUPPORTED_LIVE_FORMATS),
                    "cricketDataConfigured": cd_status != "UNCONFIGURED",
                    "cricketDataStatus": cd_status,
                    "monitoredQueueCount": len(queue_entries),
                    "confirmedLiveCount": live_count,
                    "completedDetectedCount": completed_count,
                    "lastDbUpdateAt": now_iso if updates else None,
                    "monitoredQueue": queue_entries,
                    "updates": updates,
                    "errors": errors,
                }
                self.state_path.parent.mkdir(parents=True, exist_ok=True)
                self.state_path.write_text(json.dumps(state_payload, indent=2), encoding="utf-8")

                finish_job_run(
                    conn,
                    run_id,
                    "SUCCESS" if not errors else "PARTIAL",
                    duration_ms,
                    records_fetched=len(candidates),
                    records_updated=len(updates),
                    failed_count=len(errors),
                    details={
                        "confirmedLiveCount": live_count,
                        "completedDetectedCount": completed_count,
                        "cricketDataStatus": cd_status,
                    },
                )
                return state_payload
            except Exception as exc:
                finish_job_run(conn, run_id, "FAILED", int((time.time() - started) * 1000), error_message=str(exc))
                raise


def run() -> dict[str, Any]:
    return GoogleLiveCricketSearchAgent().run_discovery_and_monitor_cycle()


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))
