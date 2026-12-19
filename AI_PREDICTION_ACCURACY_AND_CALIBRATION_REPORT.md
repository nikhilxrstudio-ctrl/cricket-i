# AI PREDICTION ACCURACY AND CALIBRATION REPORT

- **Chronological Out-of-Sample ML Backtest (`6,563` test matches):**
  - Accuracy: `63.93%` (vs `60.17%` historical baseline)
  - Log Loss: `0.6336` (vs `0.6716` baseline)
  - Brier Score: `0.2218` (vs `0.2380` baseline)
  - Expected Calibration Error (ECE): `0.0239` (vs `0.0617` baseline)
  - T20 Out-of-Sample (`4,903` matches): `65.76%` accuracy, `0.6213` LogLoss
- **NestJS Historical Backtest (`/api/predictions/accuracy/overview`, `80` matches):**
  - Overall Accuracy: `58.75%`, LogLoss: `0.6316` (vs `0.6651` baseline), Brier: `0.2202` (vs `0.2363` baseline); T20 (`50` matches): `66.0%` accuracy, `0.6059` LogLoss.
