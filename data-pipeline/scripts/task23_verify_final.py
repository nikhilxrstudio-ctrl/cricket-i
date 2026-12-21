import json
import urllib.request

BASE = "http://localhost:3001/api/cricket-intelligence/players"

with urllib.request.urlopen(BASE + "/research-monitor", timeout=20) as r:
    mon = json.loads(r.read().decode())
    print(f"=== /research-monitor (HTTP {r.status}) ===")
    print(f"  sources={len(mon['sources'])}")
    print(f"  playersResearchedViaWikipedia={mon['playersResearchedViaWikipedia']}")
    print(f"  factsByOrigin={mon['factsByOrigin']}")
    print(f"  conflictingFacts={mon['conflictingFacts']}")
    print(f"  profileCompleteness={mon['profileCompleteness']}")
    print(f"  matchupReconciliation={mon['matchupReconciliation']['matchedPairs']}/{mon['matchupReconciliation']['totalPairsChecked']} (mismatched={mon['matchupReconciliation']['mismatchedPairs']}, reconciled={mon['matchupReconciliation']['reconciled']})")

with urllib.request.urlopen(BASE + "/overview", timeout=20) as r:
    ov = json.loads(r.read().decode())
    print(f"=== /overview (HTTP {r.status}) ===")
    print(f"  players={ov['totalCanonicalPlayers']} | exact_deliv={ov['performanceRecords']['exactDeliveriesIndexed']} | reltuples={ov['performanceRecords']['approxDeliveriesIndexed']}")
    print(f"  derivedFacts={ov['performanceRecords']['derivedIntelligenceFacts']} (distinct={ov['performanceRecords']['distinctPlayersWithDerivedFacts']}) | storedMatchups={ov['performanceRecords']['storedMatchupsCount']}")
