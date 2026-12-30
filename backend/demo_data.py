from __future__ import annotations

from backend.models import (
    MatchAnalysisSession,
    TacticalSummary,
    TaggedEvent,
    TeamProfile,
)
from backend.stats import enrich_session_with_stats


def get_demo_session() -> MatchAnalysisSession:
    """Return a rich, realistic 8-rally volleyball film session synchronized to /static/demo_match.mp4."""
    team_a = TeamProfile(
        id="team_a",
        name="Pacific Coast VC",
        short_code="PCV",
        jersey_color="Deep Teal (#0d9488)",
        initial_court_side="near",
    )
    team_b = TeamProfile(
        id="team_b",
        name="Sierra Ridge VC",
        short_code="SRV",
        jersey_color="Terracotta Red (#e11d48)",
        initial_court_side="far",
    )

    raw_events = [
        # Rally 1 (00:01 - 00:05): PCV serves -> SRV in-system pass -> quick middle kill (SRV 1-0, sideout)
        TaggedEvent(
            id="demo-01", rally_number=1, set_number=1, timestamp="00:01", timestamp_seconds=1.0,
            team="team_a", player="#9 S", action="serve", result="in_play",
            zone_from=1, zone_to=5, description="Jump float serve from Zone 1 targets left-back seam",
        ),
        TaggedEvent(
            id="demo-02", rally_number=1, set_number=1, timestamp="00:02", timestamp_seconds=2.2,
            team="team_b", player="#3 L", action="receive", result="pass_3",
            zone_from=5, zone_to=3, description="3-point dime pass by libero #3 right to target",
        ),
        TaggedEvent(
            id="demo-03", rally_number=1, set_number=1, timestamp="00:03", timestamp_seconds=3.3,
            team="team_b", player="#11 S", action="set", result="assist",
            zone_from=3, zone_to=3, description="Quick 31-tempo set to middle blocker in front of setter",
        ),
        TaggedEvent(
            id="demo-04", rally_number=1, set_number=1, timestamp="00:04", timestamp_seconds=4.3,
            team="team_b", player="#15 MB", action="attack", result="kill", point_winner="team_b",
            zone_from=3, zone_to=1, description="Sharp 31 quick kill into deep Zone 1 corner before block closes",
        ),
        # Rally 2 (00:06 - 00:12): SRV serves -> PCV pass -> dug -> PCV outside transition kill (1-1, sideout)
        TaggedEvent(
            id="demo-05", rally_number=2, set_number=1, timestamp="00:06", timestamp_seconds=6.2,
            team="team_b", player="#8 OH", action="serve", result="in_play",
            zone_from=1, zone_to=6, description="Topspin jump serve driven heavy into middle back",
        ),
        TaggedEvent(
            id="demo-06", rally_number=2, set_number=1, timestamp="00:07", timestamp_seconds=7.4,
            team="team_a", player="#2 L", action="receive", result="pass_2",
            zone_from=6, zone_to=2, description="Controlled 2-point platform pass slightly right of center",
        ),
        TaggedEvent(
            id="demo-07", rally_number=2, set_number=1, timestamp="00:08", timestamp_seconds=8.5,
            team="team_a", player="#9 S", action="set", result="in_play",
            zone_from=2, zone_to=4, description="High tempo outside set to left pin Zone 4",
        ),
        TaggedEvent(
            id="demo-08", rally_number=2, set_number=1, timestamp="00:09", timestamp_seconds=9.5,
            team="team_a", player="#12 OH", action="attack", result="in_play",
            zone_from=4, zone_to=5, description="Cross-court swing slowed by SRV back-row defense",
        ),
        TaggedEvent(
            id="demo-09", rally_number=2, set_number=1, timestamp="00:10", timestamp_seconds=10.2,
            team="team_b", player="#3 L", action="dig", result="dig_success",
            zone_from=5, zone_to=6, description="Reaction dig pops ball high; SRV forced to send freeball over",
        ),
        TaggedEvent(
            id="demo-10", rally_number=2, set_number=1, timestamp="00:11", timestamp_seconds=11.1,
            team="team_a", player="#9 S", action="set", result="assist",
            zone_from=3, zone_to=2, description="Transition back-set against single blocker on right pin",
        ),
        TaggedEvent(
            id="demo-11", rally_number=2, set_number=1, timestamp="00:12", timestamp_seconds=12.0,
            team="team_a", player="#7 OPP", action="attack", result="kill", point_winner="team_a",
            zone_from=2, zone_to=2, description="Down-the-line opposite kill beats late block rotation",
        ),
        # Rally 3 (00:14 - 00:16): PCV serves ACE! (2-1 PCV, break point)
        TaggedEvent(
            id="demo-12", rally_number=3, set_number=1, timestamp="00:14", timestamp_seconds=14.2,
            team="team_a", player="#12 OH", action="serve", result="ace", point_winner="team_a",
            zone_from=1, zone_to=5, description="Short-drop tactical float clips tape and falls untouched in Zone 4/5 seam",
        ),
        # Rally 4 (00:18 - 00:23): PCV serves -> SRV out-of-system -> PCV STUFF BLOCK! (3-1 PCV, break point)
        TaggedEvent(
            id="demo-13", rally_number=4, set_number=1, timestamp="00:18", timestamp_seconds=18.0,
            team="team_a", player="#12 OH", action="serve", result="in_play",
            zone_from=1, zone_to=1, description="Deep line float forces SRV opposite to pass on the move",
        ),
        TaggedEvent(
            id="demo-14", rally_number=4, set_number=1, timestamp="00:19", timestamp_seconds=19.3,
            team="team_b", player="#10 OPP", action="receive", result="pass_1",
            zone_from=1, zone_to=6, description="1-point out-of-system pass 12 feet off the net",
        ),
        TaggedEvent(
            id="demo-15", rally_number=4, set_number=1, timestamp="00:20", timestamp_seconds=20.6,
            team="team_b", player="#3 L", action="set", result="in_play",
            zone_from=6, zone_to=4, description="Libero bump-sets predictable high ball to left pin",
        ),
        TaggedEvent(
            id="demo-16", rally_number=4, set_number=1, timestamp="00:22", timestamp_seconds=21.9,
            team="team_b", player="#8 OH", action="attack", result="blocked",
            zone_from=4, zone_to=2, description="Heavy angle swing into formed double block",
        ),
        TaggedEvent(
            id="demo-17", rally_number=4, set_number=1, timestamp="00:22", timestamp_seconds=22.2,
            team="team_a", player="#14 MB", action="block", result="stuff_block", point_winner="team_a",
            zone_from=2, zone_to=4, description="#14 MB seals seam and roofs #8 straight down inside 3m line",
        ),
        # Rally 5 (00:24 - 00:26): PCV service error (3-2 PCV)
        TaggedEvent(
            id="demo-18", rally_number=5, set_number=1, timestamp="00:25", timestamp_seconds=25.0,
            team="team_a", player="#12 OH", action="serve", result="error", point_winner="team_b",
            zone_from=1, zone_to=5, description="Aggressive jump float drifts 30cm long past endline",
        ),
        # Rally 6 (00:28 - 00:33): SRV serves -> PCV pass -> PCV pipe kill (4-2 PCV, first-ball sideout)
        TaggedEvent(
            id="demo-19", rally_number=6, set_number=1, timestamp="00:28", timestamp_seconds=28.0,
            team="team_b", player="#15 MB", action="serve", result="in_play",
            zone_from=6, zone_to=5, description="Flat float serve into left-back pocket",
        ),
        TaggedEvent(
            id="demo-20", rally_number=6, set_number=1, timestamp="00:29", timestamp_seconds=29.3,
            team="team_a", player="#12 OH", action="receive", result="pass_3",
            zone_from=5, zone_to=3, description="3-point pass freezes middle blocker in system",
        ),
        TaggedEvent(
            id="demo-21", rally_number=6, set_number=1, timestamp="00:30", timestamp_seconds=30.5,
            team="team_a", player="#9 S", action="set", result="assist",
            zone_from=3, zone_to=6, description="Deceptive bic/pipe tempo set to back-row attacker in Zone 6",
        ),
        TaggedEvent(
            id="demo-22", rally_number=6, set_number=1, timestamp="00:31", timestamp_seconds=31.6,
            team="team_a", player="#6 OH", action="attack", result="kill", point_winner="team_a",
            zone_from=6, zone_to=6, description="Explosive back-row pipe kill splits split-block into deep Zone 6",
        ),
        # Rally 7 (00:34 - 00:39): PCV serves -> SRV pass -> SRV attack error out (5-2 PCV)
        TaggedEvent(
            id="demo-23", rally_number=7, set_number=1, timestamp="00:34", timestamp_seconds=34.0,
            team="team_a", player="#14 MB", action="serve", result="in_play",
            zone_from=1, zone_to=6, description="Deep float pushes SRV passer back near baseline",
        ),
        TaggedEvent(
            id="demo-24", rally_number=7, set_number=1, timestamp="00:35", timestamp_seconds=35.3,
            team="team_b", player="#8 OH", action="receive", result="pass_2",
            zone_from=6, zone_to=2, description="2-point pass to right front",
        ),
        TaggedEvent(
            id="demo-25", rally_number=7, set_number=1, timestamp="00:36", timestamp_seconds=36.5,
            team="team_b", player="#11 S", action="set", result="in_play",
            zone_from=2, zone_to=2, description="Back-set to opposite on right pin",
        ),
        TaggedEvent(
            id="demo-26", rally_number=7, set_number=1, timestamp="00:38", timestamp_seconds=37.8,
            team="team_b", player="#10 OPP", action="attack", result="error", point_winner="team_a",
            zone_from=2, zone_to=1, description="Sharp line attempt misses wide of antenna without block touch",
        ),
        # Rally 8 (00:40 - 00:46): PCV serves -> SRV pass -> block touch -> dig -> SRV outside kill (5-3 PCV, sideout)
        TaggedEvent(
            id="demo-27", rally_number=8, set_number=1, timestamp="00:40", timestamp_seconds=40.0,
            team="team_a", player="#14 MB", action="serve", result="in_play",
            zone_from=1, zone_to=5, description="Float serve to Zone 5",
        ),
        TaggedEvent(
            id="demo-28", rally_number=8, set_number=1, timestamp="00:41", timestamp_seconds=41.2,
            team="team_b", player="#3 L", action="receive", result="pass_3",
            zone_from=5, zone_to=3, description="3-point pass on the money",
        ),
        TaggedEvent(
            id="demo-29", rally_number=8, set_number=1, timestamp="00:42", timestamp_seconds=42.2,
            team="team_b", player="#11 S", action="set", result="in_play",
            zone_from=3, zone_to=4, description="Shoot set to left pin",
        ),
        TaggedEvent(
            id="demo-30", rally_number=8, set_number=1, timestamp="00:43", timestamp_seconds=43.1,
            team="team_a", player="#7 OPP", action="block", result="block_touch",
            zone_from=2, zone_to=6, description="Soft block touch slows attack speed for backcourt transition",
        ),
        TaggedEvent(
            id="demo-31", rally_number=8, set_number=1, timestamp="00:44", timestamp_seconds=44.0,
            team="team_a", player="#2 L", action="dig", result="dig_success",
            zone_from=6, zone_to=4, description="Dig kept alive, PCV sends high emergency ball over",
        ),
        TaggedEvent(
            id="demo-32", rally_number=8, set_number=1, timestamp="00:45", timestamp_seconds=44.9,
            team="team_b", player="#11 S", action="set", result="assist",
            zone_from=3, zone_to=4, description="Fast second-chance set back to #8 OH before block resets",
        ),
        TaggedEvent(
            id="demo-33", rally_number=8, set_number=1, timestamp="00:46", timestamp_seconds=45.9,
            team="team_b", player="#8 OH", action="attack", result="kill", point_winner="team_b",
            zone_from=4, zone_to=4, description="High-hands tool off outside blocker into deep left corner",
        ),
    ]

    tactical = TacticalSummary(
        headline="Pacific Coast VC leverages aggressive seam serving and middle-pin block discipline to build an early 5–3 lead.",
        team_a_strengths=[
            "2.50 pass rating keeps setter #9 in-system for diversified right-pin and back-row pipe tempo.",
            "Aggressive Zone 4/5 seam float serving generated 1 direct Ace and forced an out-of-system roof block.",
            "100% sideout efficiency (2/2) with zero attack errors across multi-option offense.",
        ],
        team_b_strengths=[
            "Libero #3 anchors serve-receive at a 3.00 individual pass rating when targeted cleanly in Zone 5.",
            "Effective 31-tempo middle connection (#11 -> #15 MB) scores immediately when pass is inside the 3m target box.",
        ],
        key_adjustments=[
            "Sierra Ridge VC should shift #3 L half a step toward the Zone 4/5 seam on #12 OH's short-float rotation.",
            "Sierra Ridge right-side (#10 OPP) needs higher wrist contact cross-court rather than pressing low line when out-of-system.",
            "Pacific Coast VC should continue overloading Zone 1 deep serve against SRV's opposite in Rotation 1.",
        ],
        match_notes="Annotated with Gemini 4 Neon schema (sample tactical rally reel synchronized to court playback).",
    )

    session = MatchAnalysisSession(
        session_id="demo-match-01",
        title="Pacific Coast VC vs. Sierra Ridge VC — Set 1 Scouting Reel",
        source_type="demo",
        source_url="/static/demo_match.mp4",
        youtube_video_id=None,
        model_used="gemini-4-neon",
        thinking_level="high",
        fps_sampled=2.0,
        created_at="2026-12-28T22:30:00Z",
        thought_summary=(
            "Identified two distinct teams by jersey color and court orientation: Pacific Coast VC (Deep Teal, near court) "
            "and Sierra Ridge VC (Terracotta Red, far court), with contrasting white/slate liberos (#2 L near, #3 L far). "
            "Tracked 8 complete rallies (33 discrete contacts), verifying exactly one terminal point_winner per rally and "
            "cross-checking running scoreboard progression to 5-3 Pacific Coast VC."
        ),
        token_usage={
            "input_tokens": 14820,
            "thinking_tokens": 2340,
            "output_tokens": 1910,
            "total_tokens": 19070,
        },
        team_a=team_a,
        team_b=team_b,
        tactical_summary=tactical,
        events=raw_events,
    )
    return enrich_session_with_stats(session)
