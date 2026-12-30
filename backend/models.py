from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


TeamId = Literal["team_a", "team_b"]
ThinkingLevel = Literal["low", "medium", "high", "xhigh"]

EventAction = Literal[
    "serve",
    "receive",
    "set",
    "attack",
    "block",
    "dig",
    "freeball",
    "fault",
]

EventResult = Literal[
    "ace",
    "kill",
    "assist",
    "stuff_block",
    "block_touch",
    "dig_success",
    "pass_3",
    "pass_2",
    "pass_1",
    "pass_0",
    "in_play",
    "blocked",
    "error",
]


class TeamProfile(BaseModel):
    id: TeamId
    name: str = Field(description="Team display name (e.g. 'Stanford Cardinal' or 'BlueVC')")
    short_code: str = Field(description="2-4 uppercase letter abbreviation (e.g. 'STAN')")
    jersey_color: str = Field(description="Observed jersey color description (e.g. 'Crimson Red')")
    initial_court_side: str = Field(
        default="near",
        description="Initial side of court in camera view (e.g. 'near', 'far', 'left', 'right')",
    )


class TaggedEvent(BaseModel):
    id: str = Field(description="Unique event identifier")
    rally_number: int = Field(ge=1, description="1-indexed sequential rally number")
    set_number: int = Field(default=1, ge=1, description="Set number in the match")
    timestamp: str = Field(description="Video timestamp formatted as MM:SS or HH:MM:SS")
    timestamp_seconds: float = Field(ge=0.0, description="Timestamp in seconds from video start")
    team: TeamId = Field(description="Which team performed this action")
    player: Optional[str] = Field(
        default=None,
        description="Player jersey number and/or position if visible (e.g. '#12 OH', '#4 S')",
    )
    action: EventAction = Field(description="Volleyball contact or fault category")
    result: EventResult = Field(description="Outcome quality or terminal result of the action")
    point_winner: Optional[TeamId] = Field(
        default=None,
        description="Set only on the rally-ending event to indicate who won the point",
    )
    score_team_a: int = Field(default=0, ge=0, description="Running set score for Team A")
    score_team_b: int = Field(default=0, ge=0, description="Running set score for Team B")
    zone_from: Optional[int] = Field(
        default=None,
        ge=1,
        le=6,
        description="Standard volleyball court origin zone (1-6)",
    )
    zone_to: Optional[int] = Field(
        default=None,
        ge=1,
        le=6,
        description="Standard volleyball court target/landing zone (1-6)",
    )
    description: str = Field(description="Concise play-by-play annotation of the contact")
    confidence: float = Field(default=0.9, ge=0.0, le=1.0)


class TacticalSummary(BaseModel):
    headline: str
    team_a_strengths: list[str] = Field(default_factory=list)
    team_b_strengths: list[str] = Field(default_factory=list)
    key_adjustments: list[str] = Field(default_factory=list)
    match_notes: str = ""


class PlayerStatLine(BaseModel):
    player: str
    team: TeamId
    kills: int = 0
    attack_errors: int = 0
    attack_attempts: int = 0
    hitting_pct: float = 0.0
    aces: int = 0
    service_errors: int = 0
    serve_attempts: int = 0
    assists: int = 0
    stuff_blocks: int = 0
    block_touches: int = 0
    digs: int = 0
    receptions: int = 0
    pass_rating: float = 0.0
    points_contributed: float = 0.0


class TeamStatSummary(BaseModel):
    team_id: TeamId
    points_won: int = 0
    earned_points: int = 0
    unforced_errors_committed: int = 0
    kills: int = 0
    attack_errors: int = 0
    blocked_attacks: int = 0
    attack_attempts: int = 0
    hitting_pct: float = 0.0
    kill_pct: float = 0.0
    aces: int = 0
    service_errors: int = 0
    serve_attempts: int = 0
    ace_pct: float = 0.0
    serve_in_pct: float = 0.0
    receptions: int = 0
    pass_3_count: int = 0
    pass_2_count: int = 0
    pass_1_count: int = 0
    pass_0_count: int = 0
    pass_rating: float = 0.0
    assists: int = 0
    stuff_blocks: int = 0
    block_touches: int = 0
    digs: int = 0
    sideout_opportunities: int = 0
    sideouts_won: int = 0
    sideout_pct: float = 0.0
    first_ball_sideouts: int = 0
    break_points_won: int = 0
    break_point_pct: float = 0.0
    longest_run: int = 0
    zone_attack_distribution: dict[str, int] = Field(default_factory=dict)
    zone_target_distribution: dict[str, int] = Field(default_factory=dict)


class RallySummary(BaseModel):
    rally_number: int
    set_number: int
    start_timestamp: str
    start_seconds: float
    end_seconds: float
    serving_team: Optional[TeamId] = None
    point_winner: Optional[TeamId] = None
    is_sideout: bool = False
    touch_count: int = 0
    score_team_a: int = 0
    score_team_b: int = 0
    terminal_play: str = ""


class MatchAnalysisSession(BaseModel):
    session_id: str
    title: str
    source_type: Literal["youtube", "upload", "demo"]
    source_url: str
    youtube_video_id: Optional[str] = None
    model_used: str = "gemini-4-neon"
    thinking_level: ThinkingLevel = "high"
    fps_sampled: float = 1.0
    clip_start_seconds: Optional[float] = None
    clip_end_seconds: Optional[float] = None
    created_at: str
    thought_summary: Optional[str] = None
    token_usage: dict[str, int] = Field(default_factory=dict)
    team_a: TeamProfile
    team_b: TeamProfile
    tactical_summary: TacticalSummary
    events: list[TaggedEvent]
    rallies: list[RallySummary] = Field(default_factory=list)
    stats_team_a: Optional[TeamStatSummary] = None
    stats_team_b: Optional[TeamStatSummary] = None
    player_stats: list[PlayerStatLine] = Field(default_factory=list)
