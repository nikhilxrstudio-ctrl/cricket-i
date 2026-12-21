import json
import urllib.request

BASE = "http://localhost:3001/api/cricket-intelligence/players"

def fetch(path):
    url = BASE + path
    with urllib.request.urlopen(url, timeout=20) as r:
        return r.status, json.loads(r.read().decode())

print("1) Overview:")
s, ov = fetch("/overview")
print(f"   HTTP {s} | players={ov['totalCanonicalPlayers']} | exact_deliv={ov['performanceRecords']['exactDeliveriesIndexed']} | reltuples={ov['performanceRecords']['approxDeliveriesIndexed']} | facts={ov['performanceRecords']['derivedIntelligenceFacts']} (distinct={ov['performanceRecords']['distinctPlayersWithDerivedFacts']}) | matchups={ov['performanceRecords']['storedMatchupsCount']}")

print("2) Matchup leaders (T20):")
s, t20 = fetch("/matchup-leaders?format=T20&limit=3")
print(f"   HTTP {s} | count={len(t20)}")
for r in t20:
    print(f"   - {r['batterName']} vs {r['bowlerName']}: {r['runs']}/{r['balls']}b, {r['dismissals']} out, SR {r['strikeRate']} ({r['reliability']})")

print("3) Matchup leaders (ODI):")
s, odi = fetch("/matchup-leaders?format=ODI&limit=3")
print(f"   HTTP {s} | count={len(odi)}")
for r in odi:
    print(f"   - {r['batterName']} vs {r['bowlerName']}: {r['runs']}/{r['balls']}b, {r['dismissals']} out, SR {r['strikeRate']} ({r['reliability']})")

# Use first T20 leader pair for dossier, matchup phase breakdown, and compare
b_id = t20[0]["batterId"]
bw_id = t20[0]["bowlerId"]
b2_id = t20[1]["batterId"]
bw2_id = t20[2]["bowlerId"]

print(f"4) Dossier T20 (player {b_id}):")
s, d_t20 = fetch(f"/{b_id}/dossier?format=T20")
print(f"   HTTP {s} | {d_t20['player']['fullName'] or d_t20['player']['name']} | phaseDef={d_t20['phaseDefinition']}")
print(f"   batting={d_t20['batting']['runs']} runs ({d_t20['batting']['innings']} inn, SR {d_t20['batting']['strikeRate']})")
print(f"   batPhases={[(p['phase'], p['balls'], p['strikeRate']) for p in d_t20['battingPhases']]}")
print(f"   bowlPhases={[(p['phase'], p['legalBalls'], p['economy']) for p in d_t20['bowlingPhases']]}")
print(f"   storedFacts={len(d_t20['storedFacts'])}")

print(f"5) Dossier ODI (player {b_id}):")
s, d_odi = fetch(f"/{b_id}/dossier?format=ODI")
print(f"   HTTP {s} | phaseDef={d_odi['phaseDefinition']}")
print(f"   batPhases={[(p['phase'], p['balls'], p['strikeRate']) for p in d_odi['battingPhases']]}")

print(f"6) Batter vs Bowler phase breakdown ({b_id} vs {bw_id}, T20):")
s, mu = fetch(f"/matchup?batterId={b_id}&bowlerId={bw_id}&format=T20")
print(f"   HTTP {s} | reliability={mu['reliability']} | totals={mu['totals']['runs']}/{mu['totals']['balls']}b, {mu['totals']['dismissals']} out")
print(f"   byPhase={[(p['phase'], p['balls'], p['runs'], p['dismissals'], p['strikeRate']) for p in mu['byPhase']]}")

print(f"7) Compare Batters ({b_id} vs {b2_id}, T20):")
s, cb = fetch(f"/compare?p1={b_id}&p2={b2_id}&mode=batter&format=T20")
print(f"   HTTP {s} | {cb['player1']['player']['name']} vs {cb['player2']['player']['name']}")
for e in cb["edgeSummary"]:
    print(f"   - {e['metric']}: {e['player1Value']} vs {e['player2Value']} -> leader: {e['leader']}")

print(f"8) Compare Bowlers ({bw_id} vs {bw2_id}, T20):")
s, cw = fetch(f"/compare?p1={bw_id}&p2={bw2_id}&mode=bowler&format=T20")
print(f"   HTTP {s} | {cw['player1']['player']['name']} vs {cw['player2']['player']['name']}")
for e in cw["edgeSummary"]:
    print(f"   - {e['metric']}: {e['player1Value']} vs {e['player2Value']} -> leader: {e['leader']}")

print("\nALL 8 TASK 21 ENDPOINT CHECKS PASSED!")
