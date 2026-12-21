import json
import urllib.request

BASE = "http://localhost:3001/api/cricket-intelligence/players"

with urllib.request.urlopen(BASE + "/feature-diagnostics", timeout=20) as r:
    d = json.loads(r.read().decode())
    print(f"=== /feature-diagnostics (HTTP {r.status}) ===")
    print("  match:", d["match"])
    print("  leakageValidation:", d["leakageValidation"])
    print(f"  features: {d['featuresGenerated']}/{d['featuresRequested']} ({d['featureAvailabilityPct']}%)")
    print("  values:", d["features"])

with urllib.request.urlopen(BASE + "/experiment-status", timeout=20) as r:
    e = json.loads(r.read().decode())
    rep = e.get("report") or {}
    print(f"=== /experiment-status (HTTP {r.status}) ===")
    print("  status:", e["status"], "| expId:", rep.get("experimentId"))
    print("  recommendation:", rep.get("recommendation"))
