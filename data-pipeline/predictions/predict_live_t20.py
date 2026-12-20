"""Real-time CLI scorer for dedicated Live T20 2nd-Innings Chasing Win Probability (live-t20-chase-v1)."""
import json
import pickle
import sys
from pathlib import Path
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = REPO_ROOT / "data" / "models" / "live_t20_chase_model.pkl"


def parse_overs_to_legal_balls(overs_val) -> int:
    s = str(overs_val).strip()
    if "." in s:
        whole, balls = s.split(".", 1)
        w = int(whole)
        b = int(balls)
        if b < 0 or b >= 6:
            raise ValueError(f"Invalid balls component in overs '{s}'")
        return w * 6 + b
    return int(s) * 6


def main() -> None:
    raw = sys.stdin.read().strip()
    if not raw:
        print(json.dumps({"error": "Empty stdin"}))
        sys.exit(1)

    payload = json.loads(raw)
    target = int(payload["target"])
    runs = int(payload["runs"])
    wickets = int(payload["wickets"])
    if "legalBalls" in payload and payload["legalBalls"] is not None:
        legal_balls = int(payload["legalBalls"])
    else:
        legal_balls = parse_overs_to_legal_balls(payload["overs"])

    if target <= 0 or runs < 0 or wickets < 0 or wickets > 10 or legal_balls < 0 or legal_balls > 120:
        print(json.dumps({"error": "Invalid live match state bounds"}))
        sys.exit(1)

    if runs >= target:
        print(json.dumps({"status": "COMPLETED_CHASE_WON", "chaseWinProb": 100.0, "defendWinProb": 0.0, "isLiveModel": True}))
        return
    if wickets >= 10 or legal_balls >= 120:
        print(json.dumps({"status": "COMPLETED_DEFEND_WON", "chaseWinProb": 0.0, "defendWinProb": 100.0, "isLiveModel": True}))
        return

    runs_req = float(target - runs)
    balls_rem = float(120 - legal_balls)
    wkts_rem = float(10 - wickets)
    crr = (runs / (legal_balls / 6.0)) if legal_balls > 0 else 0.0
    rrr = runs_req / (balls_rem / 6.0)

    with open(MODEL_PATH, "rb") as f:
        bundle = pickle.load(f)

    x = np.array([[runs_req, balls_rem, wkts_rem, crr, rrr, float(target)]], dtype=float)
    p_chase = float(bundle["model"].predict_proba(x)[0, 1])
    chase_pct = round(p_chase * 100.0, 1)
    defend_pct = round(100.0 - chase_pct, 1)

    print(
        json.dumps(
            {
                "status": "LIVE_IN_PLAY",
                "isLiveModel": True,
                "modelVersion": bundle["modelVersion"],
                "legalBalls": legal_balls,
                "runsRequired": int(runs_req),
                "ballsRemaining": int(balls_rem),
                "wicketsRemaining": int(wkts_rem),
                "crr": round(crr, 2),
                "rrr": round(rrr, 2),
                "target": target,
                "chaseWinProb": chase_pct,
                "defendWinProb": defend_pct,
            }
        )
    )


if __name__ == "__main__":
    main()
