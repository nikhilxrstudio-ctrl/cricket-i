"""Validation rules for parsed Cricsheet match records."""

from dataclasses import dataclass
from typing import List

from parsers.cricsheet_parser import ParsedMatch


@dataclass
class ValidationIssue:
    severity: str  # "WARNING" | "ERROR"
    category: str
    message: str


def validate_match(match: ParsedMatch) -> List[ValidationIssue]:
    """Validate structural integrity and data quality of a parsed match."""
    issues: List[ValidationIssue] = []

    if not match.venue_name:
        issues.append(ValidationIssue("WARNING", "missing_venue", f"Match {match.external_match_id} has no venue"))

    if not match.city:
        issues.append(ValidationIssue("WARNING", "missing_city", f"Match {match.external_match_id} has no city"))

    if not match.competition_name:
        issues.append(
            ValidationIssue("WARNING", "missing_competition", f"Match {match.external_match_id} has no event/competition")
        )

    if not match.innings:
        issues.append(
            ValidationIssue("WARNING", "missing_innings", f"Match {match.external_match_id} has 0 innings records")
        )

    for inn in match.innings:
        if not inn.deliveries:
            issues.append(
                ValidationIssue(
                    "WARNING",
                    "missing_deliveries",
                    f"Match {match.external_match_id} innings {inn.innings_number} has 0 deliveries",
                )
            )
            continue

        for d in inn.deliveries:
            if d.batter_name not in match.registry_people:
                issues.append(
                    ValidationIssue(
                        "WARNING",
                        "missing_registry_id",
                        f"Batter '{d.batter_name}' missing Cricsheet registry ID in {match.external_match_id}",
                    )
                )
            if d.bowler_name not in match.registry_people:
                issues.append(
                    ValidationIssue(
                        "WARNING",
                        "missing_registry_id",
                        f"Bowler '{d.bowler_name}' missing Cricsheet registry ID in {match.external_match_id}",
                    )
                )
            if d.runs_batter + d.runs_extras != d.runs_total:
                issues.append(
                    ValidationIssue(
                        "ERROR",
                        "runs_mismatch",
                        f"Runs sum mismatch in {match.external_match_id} inn {inn.innings_number} over {d.over_number}.{d.delivery_number}",
                    )
                )

    return issues
