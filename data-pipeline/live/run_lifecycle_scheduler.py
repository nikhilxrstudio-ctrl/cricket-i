"""Single-owner Python cron scheduler for live discovery, score sync, completion detection, and finalization."""
import os
import signal
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from live.discover_live_matches import run as run_discover
from live.discover_upcoming_matches import run as run_discover_upcoming
from live.sync_live_scores import run as run_sync_live
from live.detect_completed_matches import run as run_detect_completed
from live.sync_final_scorecards import run as run_final_scorecards
from live.sync_recent_cricsheet import run as run_recent_cricsheet
from live.retry_pending_finalizations import run as run_retry_pending
from live.reconcile_completed_matches import run as run_reconcile
from live_agent.cricket_live_intelligence_agent import run_active_live_fast_cycle, run_agent_cycle
from live_agent.google_live_cricket_search_agent import run as run_google_live_search

LOCK_FILE = Path(__file__).resolve().parent / ".scheduler.lock"
STOP_REQUESTED = False


def _handle_signal(signum, frame):
    global STOP_REQUESTED
    STOP_REQUESTED = True


signal.signal(signal.SIGINT, _handle_signal)
signal.signal(signal.SIGTERM, _handle_signal)


def _is_pid_running(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        handle = ctypes.windll.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if handle:
            ctypes.windll.kernel32.CloseHandle(handle)
            return True
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def main():
    if LOCK_FILE.exists():
        try:
            old_pid = int(LOCK_FILE.read_text(encoding="utf-8").strip())
        except Exception:
            old_pid = -1
        if _is_pid_running(old_pid):
            print(f"Scheduler lock active for running PID {old_pid} at {LOCK_FILE}; exiting to avoid overlap.")
            sys.exit(1)
        else:
            print(f"Removing stale scheduler lock for dead PID {old_pid}.")
            LOCK_FILE.unlink()

    LOCK_FILE.write_text(str(os.getpid()), encoding="utf-8")
    intervals = {
        "google_live_cricket_search_agent": int(os.environ.get("CRON_GOOGLE_LIVE_SEARCH_SECONDS", "60")), # 1 min
        "cricket_live_intelligence_agent": int(os.environ.get("CRON_LIVE_AGENT_SECONDS", "120")), # 2 min
        "upcoming_match_discovery": int(os.environ.get("CRON_UPCOMING_SECONDS", "1800")),   # 30 min
        "discover_live_matches": int(os.environ.get("CRON_DISCOVER_SECONDS", "600")),        # 10 min
        "sync_live_scores": int(os.environ.get("CRON_LIVE_SYNC_SECONDS", "120")),           # 2 min
        "detect_completed_matches": int(os.environ.get("CRON_DETECT_COMPLETED_SECONDS", "300")), # 5 min
        "sync_final_scorecards": int(os.environ.get("CRON_FINAL_SCORECARD_SECONDS", "300")),    # 5 min
        "ball_by_ball_reconciliation": int(os.environ.get("CRON_CRICSHEET_7D_SECONDS", "3600")), # 1 hour
        "retry_pending_finalizations": int(os.environ.get("CRON_RETRY_SECONDS", "600")),   # 10 min
        "reconcile_completed_matches": int(os.environ.get("CRON_RECONCILE_SECONDS", "86400")), # daily
    }
    jobs = {
        "google_live_cricket_search_agent": run_google_live_search,
        "cricket_live_intelligence_agent": run_agent_cycle,
        "upcoming_match_discovery": run_discover_upcoming,
        "discover_live_matches": run_discover,
        "sync_live_scores": run_sync_live,
        "detect_completed_matches": run_detect_completed,
        "sync_final_scorecards": run_final_scorecards,
        "ball_by_ball_reconciliation": run_recent_cricsheet,
        "retry_pending_finalizations": run_retry_pending,
        "reconcile_completed_matches": run_reconcile,
    }
    last_run = {name: 0.0 for name in jobs}

    fast_interval = int(os.environ.get("CRON_ACTIVE_LIVE_FAST_SECONDS", "15"))

    def _fast_live_loop():
        while not STOP_REQUESTED:
            try:
                res = run_active_live_fast_cycle()
                print(
                    f"[active_live_fast_sync] -> live={res.get('confirmedLive')} updated={res.get('matchesUpdated')} durationMs={res.get('durationMs')}"
                )
            except Exception as exc:
                print(f"[active_live_fast_sync] ERROR: {exc}")
            for _ in range(fast_interval):
                if STOP_REQUESTED:
                    break
                time.sleep(1)

    fast_thread = threading.Thread(target=_fast_live_loop, name="ActiveLiveFastLoop", daemon=True)
    fast_thread.start()

    print("Python Live Lifecycle Scheduler started with intervals (s):", {**intervals, "active_live_fast_sync": fast_interval})
    try:
        while not STOP_REQUESTED:
            now = time.time()
            for name, fn in jobs.items():
                if STOP_REQUESTED:
                    break
                if now - last_run[name] >= intervals[name]:
                    last_run[name] = now
                    try:
                        res = fn()
                        print(f"[{name}] -> {res}")
                    except Exception as exc:
                        print(f"[{name}] ERROR: {exc}")
            time.sleep(5)
    finally:
        if LOCK_FILE.exists():
            LOCK_FILE.unlink()
        print("Python Live Lifecycle Scheduler stopped cleanly.")


if __name__ == "__main__":
    main()
