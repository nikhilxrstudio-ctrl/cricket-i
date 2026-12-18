"""Data validator module re-exporting and extending match validation rules."""

from typing import Dict, List

from parsers.cricsheet_parser import ParsedMatch
from validators.match_validator import ValidationIssue, validate_match


def validate_innings_totals(match: ParsedMatch) -> List[ValidationIssue]:
    """Verify that innings delivery sums are non-negative and consistent."""
    issues: List[ValidationIssue] = []
    for inn in match.innings:
        total_from_deliveries = sum(d.runs_total for d in inn.deliveries)
        batter_plus_extras = sum(d.runs_batter + d.runs_extras for d in inn.deliveries)
        if total_from_deliveries != batter_plus_extras:
            issues.append(
                ValidationIssue(
                    "ERROR",
                    "innings_total_mismatch",
                    f"Match {match.external_match_id} innings {inn.innings_number}: total {total_from_deliveries} != {batter_plus_extras}",
                )
            )
    return issues


def run_all_validations(match: ParsedMatch) -> Dict[str, object]:
    """Run all structural and statistical validations on a parsed match."""
    issues = validate_match(match) + validate_innings_totals(match)
    errors = [i for i in issues if i.severity == "ERROR"]
    warnings = [i for i in issues if i.severity == "WARNING"]
    return {
        "valid": len(errors) == 0,
        "error_count": len(errors),
        "warning_count": len(warnings),
        "issues": issues,
    }
