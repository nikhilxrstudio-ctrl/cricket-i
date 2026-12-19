"""Validated dataclasses and contracts for CricketLiveIntelligenceAgent."""
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Literal, Optional


MonitoringTier = Literal[
    "PRE_MATCH_FAR",
    "PRE_MATCH_APPROACHING",
    "PRE_MATCH_IMMINENT",
    "START_WINDOW_ACTIVE",
    "STALE_PAST_START",
    "ACTIVE_LIVE",
    "FINALIZATION_PENDING",
]

LifecycleStatus = Literal[
    "SCHEDULED",
    "LIVE",
    "DELAYED",
    "INTERRUPTED",
    "COMPLETED_PENDING_DETAILS",
    "FINALIZING",
    "FINALIZED",
    "ABANDONED",
    "NO_RESULT",
    "POSTPONED",
    "CANCELLED",
]


@dataclass
class MonitoredMatch:
    id: int
    match_date: date
    format: str
    lifecycle_status: str
    is_live: bool
    team1_id: int
    team1_name: str
    team2_id: int
    team2_name: str
    tier: MonitoringTier
    recommended_interval_sec: int
    start_datetime: Optional[datetime] = None
    venue_name: Optional[str] = None
    competition_name: Optional[str] = None
    external_match_id: Optional[str] = None
    source_code: Optional[str] = None
    winner_id: Optional[int] = None
    match_status: Optional[str] = None
    data_completeness: Optional[str] = None
    minutes_from_start: Optional[float] = None


@dataclass
class FieldObservation:
    field_name: str
    value: Any
    source_name: str
    source_priority: int
    observed_at: datetime
    confidence: float
    source_url: Optional[str] = None

    def __post_init__(self) -> None:
        if not (0.0 <= self.confidence <= 1.0):
            raise ValueError(f"confidence must be in [0, 1], got {self.confidence}")


@dataclass
class DiscoveredSourceRecord:
    domain: str
    url: str
    title: str
    match_id: int
    query: str
    robots_allowed: bool
    access_method: Literal["rss_feed", "public_api", "public_web_permitted", "restricted"]
    discovered_at: datetime
    capabilities: list[str] = field(default_factory=list)


@dataclass
class CollectedMatchOutcome:
    match_id: int
    lifecycle_status: LifecycleStatus
    is_live: bool
    match_status_text: str
    source_name: str
    source_priority: int
    confidence: float
    winner_team_name: Optional[str] = None
    winner_team_id: Optional[int] = None
    result_type: Optional[str] = None
    win_margin_runs: Optional[int] = None
    win_margin_wickets: Optional[int] = None
    toss_winner_name: Optional[str] = None
    toss_decision: Optional[Literal["bat", "field"]] = None
    team1_score_text: Optional[str] = None
    team2_score_text: Optional[str] = None
    target_runs: Optional[int] = None
    current_innings_number: Optional[int] = None
    innings_snapshots: list[dict[str, Any]] = field(default_factory=list)
    source_url: Optional[str] = None
    observations: list[FieldObservation] = field(default_factory=list)
    evidence_summary: str = ""

    def __post_init__(self) -> None:
        if not (0.0 <= self.confidence <= 1.0):
            raise ValueError(f"confidence must be in [0, 1], got {self.confidence}")
        if self.win_margin_runs is not None and self.win_margin_runs < 0:
            raise ValueError("win_margin_runs cannot be negative")
        if self.win_margin_wickets is not None and not (1 <= self.win_margin_wickets <= 10):
            raise ValueError("win_margin_wickets must be between 1 and 10")
