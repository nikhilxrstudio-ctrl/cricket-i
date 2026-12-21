# TASK 29 — V18 Historical Last 5 Matches Prediction Audit

**Environment:** LOCAL DEVELOPMENT ONLY (`postgresql://localhost:5432/cricket_intelligence`)  
**Model Version:** `v18.0-elo-player-ml` (Protected Champion — NOT modified)  
**Champion SHA-256:** `d09cdd7967e752b89ee3f168edbf86c32f327cf938e454d29713ec051dd3610a`  
**Approximate Training Cutoff:** `2024-04-27` (all 5 matches are strictly post-cutoff → `GENUINE_OUT_OF_SAMPLE`)  
**Executed At:** `2026-12-21T15:10:01Z`  

---

## 1. Selection Query

```sql
SELECT m.id, m.match_date, m.format, t1.name AS team1_name, t2.name AS team2_name,
       w.name AS winner_name, v.name AS venue_name, c.name AS competition_name
FROM matches m
JOIN teams t1 ON t1.id = m.team1_id
JOIN teams t2 ON t2.id = m.team2_id
JOIN teams w ON w.id = m.winner_id
LEFT JOIN venues v ON v.id = m.venue_id
LEFT JOIN competitions c ON c.id = m.competition_id
WHERE m.winner_id IS NOT NULL
  AND m.is_live = false
  AND m.team1_id <> m.team2_id
ORDER BY m.match_date DESC, m.id DESC
LIMIT 5;
```

---

## 2. V18 Predictions vs Actual Results

| No. | Match Date | Format | Match | V18 Predicted Winner | Team A Probability | Team B Probability | Actual Winner | Result | Evaluation Classification |
|---|---|---|---|---|---:|---:|---|---|---|
| 1 | 2026-12-20 | T20 | Abu Dhabi Knight Riders vs Gulf Giants | Gulf Giants | 44.86% | 55.14% | Abu Dhabi Knight Riders | INCORRECT | `GENUINE_OUT_OF_SAMPLE` |
| 2 | 2026-12-20 | T20 | Perth Scorchers vs Hobart Hurricanes | Perth Scorchers | 53.95% | 46.05% | Perth Scorchers | CORRECT | `GENUINE_OUT_OF_SAMPLE` |
| 3 | 2026-12-19 | T20 | Singapore vs Thailand | Thailand | 20.50% | 79.50% | Thailand | CORRECT | `GENUINE_OUT_OF_SAMPLE` |
| 4 | 2026-12-19 | T20 | Singapore vs Philippines | Philippines | 35.10% | 64.90% | Singapore | INCORRECT | `GENUINE_OUT_OF_SAMPLE` |
| 5 | 2026-12-19 | T20 | Bahrain vs Bhutan | Bahrain | 76.57% | 23.43% | Bahrain | CORRECT | `GENUINE_OUT_OF_SAMPLE` |

### Shadow Task 28 Ensemble Comparison (Same 5 Matches)

| No. | Match | Shadow Ensemble Winner | Team A Prob | Shadow Result |
|---|---|---|---|---|
| 1 | Abu Dhabi Knight Riders vs Gulf Giants | Gulf Giants | 47.80% | INCORRECT |
| 2 | Perth Scorchers vs Hobart Hurricanes | Perth Scorchers | 58.72% | CORRECT |
| 3 | Singapore vs Thailand | Thailand | 21.09% | CORRECT |
| 4 | Singapore vs Philippines | Philippines | 35.04% | INCORRECT |
| 5 | Bahrain vs Bhutan | Bahrain | 80.09% | CORRECT |

---

## 3. Summary Metrics

- **Total Selected Matches:** `5`
- **Evaluated Matches:** `5` (`0` not evaluable)
- **Correct Predictions:** **`3`**
- **Incorrect Predictions:** **`2`**
- **Overall Accuracy:** **`60.00%`** (`3 / 5 × 100`)
- **Genuine Out-of-Sample Accuracy:** **`60.00%`** (`3 / 5`)
- **In-Sample Count / Accuracy:** `0` (`N/A`)
- **Average Probability Assigned to Actual Winner:** **`58.00%`**
- **Shadow Task 28 Ensemble Accuracy:** **`60.00%`** (`3 / 5`)

> [!NOTE]
> Five matches are a small diagnostic sample and cannot establish long-term model accuracy. A replay performed today using strictly pre-match features is a **historical model evaluation**, not proof that a live prediction was issued before the match started.

Reproducible script: `data-pipeline/intelligence/task29_v18_last5_audit.py`  
JSON output: `data/reports/task29_v18_last5_audit.json`  
Live API: `GET /api/cricket-intelligence/players/v18-last5-audit`
