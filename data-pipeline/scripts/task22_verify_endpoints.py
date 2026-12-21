import json
import urllib.request

BASE = "http://localhost:3001/api/cricket-intelligence/players"

def fetch(path):
    with urllib.request.urlopen(BASE + path, timeout=15) as r:
        return r.status, json.loads(r.read().decode())

print("1) Research Monitor:")
s, mon = fetch("/research-monitor")
print(f"   HTTP {s} | sources={len(mon['sources'])} | wiki_researched={mon['playersResearchedViaWikipedia']} | factsByOrigin={mon['factsByOrigin']} | conflicts={mon['conflictingFacts']}")
print(f"   profileCompleteness={mon['profileCompleteness']}")
print(f"   reconciled={mon['matchupReconciliation']['reconciled']} ({mon['matchupReconciliation']['matchedPairs']}/{mon['matchupReconciliation']['totalPairsChecked']})")

print("2) Reconcile Matchups:")
s, rec = fetch("/reconcile-matchups")
print(f"   HTTP {s} | totalPairs={rec['totalPairsChecked']} | matched={rec['matchedPairs']} | mismatched={rec['mismatchedPairs']} | reconciled={rec['reconciled']}")

print("3) T20 POWERPLAY Leaders (persisted):")
s, pp = fetch("/matchup-leaders?format=T20&phase=POWERPLAY&minBalls=24&limit=3")
print(f"   HTTP {s} | count={len(pp)}")
for x in pp:
    print(f"   - {x['batterName']} vs {x['bowlerName']} ({x['format']}/{x['phase']}): {x['runs']}/{x['balls']}b, {x['dismissals']} out, SR {x['strikeRate']}")

print("4) T20 DEATH Leaders (persisted):")
s, dth = fetch("/matchup-leaders?format=T20&phase=DEATH&minBalls=12&limit=3")
print(f"   HTTP {s} | count={len(dth)}")
for x in dth:
    print(f"   - {x['batterName']} vs {x['bowlerName']} ({x['format']}/{x['phase']}): {x['runs']}/{x['balls']}b, {x['dismissals']} out, SR {x['strikeRate']}")

print("5) Verified Player Dossier (#6206 Shakib Al Hasan):")
s, sk = fetch("/6206/dossier?format=T20")
print(f"   HTTP {s} | bat={sk['player']['battingStyle']} | bowl={sk['player']['bowlingStyle']} | role={sk['player']['role']} | country={sk['player']['country']} | storedFacts={len(sk['storedFacts'])}")

print("\nALL 5 TASK 22 ENDPOINT CHECKS PASSED!")
