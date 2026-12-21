"""One-off safe additive sync: Local v18.0-elo-player-ml registry & predictions -> Neon PROD.

Safety guarantees:
- Never deletes or overwrites historical v16.1/v17.0 predictions.
- Only inserts missing prediction_model_versions (sets v18 active) and missing v18 match_predictions
  + prediction_factors + prediction_history for matches that exist in Neon PROD.
- Never prints database URLs or passwords.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor, execute_values

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "data-pipeline"))

from common.database import get_connection as get_local_conn

NEON_URL = os.environ.get("NEON_DATABASE_URL", "").strip()
NEON_HOSTADDR = os.environ.get("NEON_HOSTADDR", "3.147.219.177").strip()

if not NEON_URL:
    print("ERROR: NEON_DATABASE_URL env var not set.")
    sys.exit(2)


def get_neon_conn():
    kwargs = {"cursor_factory": RealDictCursor, "connect_timeout": 15}
    if NEON_HOSTADDR:
        kwargs["hostaddr"] = NEON_HOSTADDR
    return psycopg2.connect(NEON_URL, **kwargs)


def main(dry_run: bool = True) -> None:
    with get_local_conn() as lconn, get_neon_conn() as nconn:
        lcur = lconn.cursor()
        ncur = nconn.cursor()

        # 1. Check current Neon PROD registry
        ncur.execute("SELECT id, model_name, version, is_active FROM prediction_model_versions ORDER BY id")
        neon_models = ncur.fetchall()
        print("NEON_MODELS_BEFORE:", [dict(r) for r in neon_models])

        ncur.execute("SELECT model_version, COUNT(*) AS cnt FROM match_predictions GROUP BY model_version ORDER BY cnt DESC")
        print("NEON_PREDS_BEFORE:", [dict(r) for r in ncur.fetchall()])

        lcur.execute("SELECT * FROM prediction_model_versions WHERE version = 'v18.0-elo-player-ml' LIMIT 1")
        v18_row = lcur.fetchone()
        assert v18_row is not None, "v18.0-elo-player-ml not found locally!"

        # Check matching match IDs in Neon
        ncur.execute("SELECT id FROM matches")
        neon_match_ids = {int(r["id"]) for r in ncur.fetchall()}
        print("NEON_TOTAL_MATCHES:", len(neon_match_ids))

        lcur.execute("SELECT * FROM match_predictions WHERE model_version = 'v18.0-elo-player-ml' ORDER BY id ASC")
        local_v18_preds = lcur.fetchall()
        eligible_preds = [p for p in local_v18_preds if int(p["match_id"]) in neon_match_ids]
        print(f"LOCAL_V18_PREDS: {len(local_v18_preds)} | ELIGIBLE_IN_NEON: {len(eligible_preds)}")

        # Already synced check (by match_id + model_version + generated_at)
        ncur.execute("SELECT match_id, generated_at FROM match_predictions WHERE model_version = 'v18.0-elo-player-ml'")
        existing_keys = {(int(r["match_id"]), str(r["generated_at"])) for r in ncur.fetchall()}
        to_insert = [p for p in eligible_preds if (int(p["match_id"]), str(p["generated_at"])) not in existing_keys]
        print(f"V18_PREDS_TO_INSERT: {len(to_insert)}")

        if dry_run:
            print("DRY_RUN complete — no Neon writes made.")
            return

        # 2. Upsert v18 registry row and set it active
        ncur.execute("UPDATE prediction_model_versions SET is_active = false WHERE is_active = true")
        ncur.execute(
            """
            INSERT INTO prediction_model_versions (
                model_name, version, format, training_window, train_samples, test_samples,
                feature_count, accuracy, log_loss, brier_score, ece, is_active,
                artifact_path, metrics_json, trained_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, true, %s, %s::jsonb, %s)
            ON CONFLICT (model_name, version, format) DO UPDATE SET
                is_active = true,
                accuracy = EXCLUDED.accuracy,
                log_loss = EXCLUDED.log_loss,
                brier_score = EXCLUDED.brier_score,
                ece = EXCLUDED.ece,
                feature_count = EXCLUDED.feature_count,
                metrics_json = EXCLUDED.metrics_json
            RETURNING id
            """,
            (
                v18_row["model_name"],
                v18_row["version"],
                v18_row["format"],
                v18_row["training_window"],
                v18_row["train_samples"],
                v18_row["test_samples"],
                v18_row["feature_count"],
                v18_row["accuracy"],
                v18_row["log_loss"],
                v18_row["brier_score"],
                v18_row["ece"],
                v18_row["artifact_path"],
                json.dumps(v18_row["metrics_json"]),
                v18_row["trained_at"],
            ),
        )
        v18_neon_id = ncur.fetchone()["id"]
        print(f"V18_REGISTRY_ACTIVE_IN_NEON id={v18_neon_id}")

        # 3. Insert v18 match_predictions + batch factors in 1 roundtrip
        inserted_preds = 0
        local_pids = [int(p["id"]) for p in to_insert]
        factors_by_local_pid: dict[int, list] = {}
        if local_pids:
            lcur.execute(
                "SELECT * FROM prediction_factors WHERE prediction_id = ANY(%s) ORDER BY id ASC",
                (local_pids,),
            )
            for frow in lcur.fetchall():
                factors_by_local_pid.setdefault(int(frow["prediction_id"]), []).append(frow)

        pred_tuples = [
            (
                p["match_id"],
                p["model_version"],
                p["prediction_stage"],
                p["predicted_team_id"],
                p["team_a_win_probability"],
                p["team_b_win_probability"],
                p["tie_or_no_result_prob"],
                p["confidence_level"],
                p["confidence_reason"],
                json.dumps(p["feature_data_snapshot"], default=str),
                json.dumps(p["missing_data"], default=str),
                p["generated_at"],
            )
            for p in to_insert
        ]
        factor_tuples = []
        if pred_tuples:
            returned = execute_values(
                ncur,
                """
                INSERT INTO match_predictions (
                    match_id, model_version, prediction_stage, predicted_team_id,
                    team_a_win_probability, team_b_win_probability, tie_or_no_result_prob,
                    confidence_level, confidence_reason, feature_data_snapshot, missing_data, generated_at
                ) VALUES %s RETURNING id
                """,
                pred_tuples,
                template="(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,%s)",
                fetch=True,
                page_size=200,
            )
            inserted_preds = len(returned)
            for p, rnew in zip(to_insert, returned):
                new_pid = int(rnew["id"])
                for frow in factors_by_local_pid.get(int(p["id"]), []):
                    factor_tuples.append(
                        (
                            new_pid,
                            frow["factor_name"],
                            frow["factor_value"],
                            frow["factor_weight"],
                            frow["factor_contribution"],
                            frow["source_references"],
                            frow["explanation"],
                        )
                    )

        inserted_factors = 0
        if factor_tuples:
            execute_values(
                ncur,
                """
                INSERT INTO prediction_factors (
                    prediction_id, factor_name, factor_value, factor_weight,
                    factor_contribution, source_references, explanation
                ) VALUES %s
                """,
                factor_tuples,
                page_size=500,
            )
            inserted_factors = len(factor_tuples)

        nconn.commit()
        print(f"COMMITTED: inserted_preds={inserted_preds}, inserted_factors={inserted_factors}")

        ncur.execute("SELECT model_version, COUNT(*) AS cnt FROM match_predictions GROUP BY model_version ORDER BY cnt DESC")
        print("NEON_PREDS_AFTER:", [dict(r) for r in ncur.fetchall()])


if __name__ == "__main__":
    dry = "--apply" not in sys.argv
    main(dry_run=dry)
