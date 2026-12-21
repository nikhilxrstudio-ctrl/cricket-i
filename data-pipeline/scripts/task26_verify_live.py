import json
import urllib.request

BASE = "http://localhost:3001/api/cricket-intelligence/players"

with urllib.request.urlopen(BASE + "/shadow-prediction", timeout=20) as r:
    s = json.loads(r.read().decode())
    print(f"=== /shadow-prediction (HTTP {r.status}) ===")
    print("  mode:", s["mode"], "| championProtected:", s["championProtected"])
    print("  match:", s["match"])
    print("  championV18:", s["championV18"])
    print("  shadowSignal:", s["shadowPlayerIntelligence"]["shadowSignal"], "| availPct:", s["shadowPlayerIntelligence"]["featureAvailabilityPct"])

with urllib.request.urlopen(BASE + "/experiment-status", timeout=20) as r:
    e = json.loads(r.read().decode())
    rep = e.get("report") or {}
    print(f"=== /experiment-status (HTTP {r.status}) ===")
    print("  status:", e["status"], "| expId:", rep.get("experimentId"))
    print("  recommendation:", rep.get("recommendation"))
    print("  pooled keys:", list((rep.get("pooledMetrics") or {}).keys()))
