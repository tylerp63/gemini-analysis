from __future__ import annotations

import re
from collections import defaultdict
from typing import Iterable

from backend.models import (
    MatchAnalysisSession,
    PlayerStatLine,
    RallySummary,
    TaggedEvent,
    TeamId,
    TeamStatSummary,
)

PASS_WEIGHTS = {
    "pass_3": 3.0,
    "pass_2": 2.0,
    "pass_1": 1.0,
    "pass_0": 0.0,
    "error": 0.0,
}


def parse_timestamp_to_seconds(ts: str | float | int) -> float:
    """Convert MM:SS, HH:MM:SS, or raw seconds into float seconds."""
    if isinstance(ts, (int, float)):
        return max(0.0, float(ts))
    cleaned = str(ts).strip()
    if not cleaned:
        return 0.0
    if re.fullmatch(r"\d+(\.\d+)?s?", cleaned):
        return max(0.0, float(cleaned.rstrip("s")))
    parts = cleaned.split(":")
    try:
        if len(parts) == 2:
            minutes = int(parts[0])
            seconds = float(parts[1])
            return max(0.0, minutes * 60.0 + seconds)
        if len(parts) == 3:
            hours = int(parts[0])
            minutes = int(parts[1])
            seconds = float(parts[2])
            return max(0.0, hours * 3600.0 + minutes * 60.0 + seconds)
    except ValueError:
        return 0.0
    return 0.0


def format_seconds_to_timestamp(seconds: float) -> str:
    """Format seconds into MM:SS or HH:MM:SS."""
    total = max(0, int(round(seconds)))
    hrs = total // 3600
    mins = (total % 3600) // 60
    secs = total % 60
    if hrs > 0:
        return f"{hrs:02d}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"


def normalize_and_score_events(events: Iterable[TaggedEvent]) -> list[TaggedEvent]:
    """Sort events chronologically, normalize timestamps, and compute running scores per set."""
    ordered = sorted(
        events,
        key=lambda e: (e.set_number, parse_timestamp_to_seconds(e.timestamp or e.timestamp_seconds), e.rally_number),
    )

    current_set = None
    score_a = 0
    score_b = 0
    normalized: list[TaggedEvent] = []

    for idx, ev in enumerate(ordered, start=1):
        if current_set != ev.set_number:
            current_set = ev.set_number
            score_a = 0
            score_b = 0

        sec = ev.timestamp_seconds if ev.timestamp_seconds > 0 else parse_timestamp_to_seconds(ev.timestamp)
        ts_str = ev.timestamp.strip() if ev.timestamp and ":" in ev.timestamp else format_seconds_to_timestamp(sec)

        inferred_winner = ev.point_winner
        if inferred_winner is None:
            opp: TeamId = "team_b" if ev.team == "team_a" else "team_a"
            if ev.result in ("kill", "ace", "stuff_block"):
                inferred_winner = ev.team
            elif ev.result == "error":
                inferred_winner = opp

        if inferred_winner == "team_a":
            score_a += 1
        elif inferred_winner == "team_b":
            score_b += 1

        updated = ev.model_copy(
            update={
                "id": ev.id or f"ev-{idx:04d}",
                "timestamp": ts_str,
                "timestamp_seconds": round(sec, 2),
                "point_winner": inferred_winner,
                "score_team_a": score_a,
                "score_team_b": score_b,
            }
        )
        normalized.append(updated)

    return normalized


def build_rally_summaries(events: list[TaggedEvent]) -> list[RallySummary]:
    """Group play-by-play events into rally summaries."""
    by_rally: dict[tuple[int, int], list[TaggedEvent]] = defaultdict(list)
    for ev in events:
        by_rally[(ev.set_number, ev.rally_number)].append(ev)

    rallies: list[RallySummary] = []
    for (set_num, rally_num), group in sorted(by_rally.items(), key=lambda item: (item[0][0], item[0][1])):
        first = group[0]
        last = group[-1]
        serving_team = next((e.team for e in group if e.action == "serve"), None)
        winner = next((e.point_winner for e in reversed(group) if e.point_winner is not None), None)
        is_sideout = bool(serving_team and winner and serving_team != winner)
        terminal_ev = next((e for e in reversed(group) if e.point_winner is not None), last)

        rallies.append(
            RallySummary(
                rally_number=rally_num,
                set_number=set_num,
                start_timestamp=first.timestamp,
                start_seconds=first.timestamp_seconds,
                end_seconds=last.timestamp_seconds,
                serving_team=serving_team,
                point_winner=winner,
                is_sideout=is_sideout,
                touch_count=len(group),
                score_team_a=last.score_team_a,
                score_team_b=last.score_team_b,
                terminal_play=terminal_ev.description,
            )
        )
    return rallies


def compute_match_statistics(
    events: list[TaggedEvent],
) -> tuple[list[TaggedEvent], list[RallySummary], TeamStatSummary, TeamStatSummary, list[PlayerStatLine]]:
    """Deterministically compute complete volleyball box-score stats for both teams and players."""
    normalized_events = normalize_and_score_events(events)
    rallies = build_rally_summaries(normalized_events)

    team_stats: dict[TeamId, TeamStatSummary] = {
        "team_a": TeamStatSummary(team_id="team_a"),
        "team_b": TeamStatSummary(team_id="team_b"),
    }

    pass_weighted_sum: dict[TeamId, float] = {"team_a": 0.0, "team_b": 0.0}
    zone_origin_counts: dict[TeamId, dict[str, int]] = {
        "team_a": {str(z): 0 for z in range(1, 7)},
        "team_b": {str(z): 0 for z in range(1, 7)},
    }
    zone_target_counts: dict[TeamId, dict[str, int]] = {
        "team_a": {str(z): 0 for z in range(1, 7)},
        "team_b": {str(z): 0 for z in range(1, 7)},
    }

    player_map: dict[tuple[TeamId, str], PlayerStatLine] = {}
    player_pass_sum: dict[tuple[TeamId, str], float] = defaultdict(float)

    def get_player_line(team: TeamId, raw_player: str | None) -> tuple[tuple[TeamId, str], PlayerStatLine] | None:
        if not raw_player or not raw_player.strip() or raw_player.strip().lower() in ("unknown", "n/a", "team"):
            return None
        label = raw_player.strip()
        key = (team, label)
        if key not in player_map:
            player_map[key] = PlayerStatLine(player=label, team=team)
        return key, player_map[key]

    for ev in normalized_events:
        ts = team_stats[ev.team]
        p_entry = get_player_line(ev.team, ev.player)

        if ev.point_winner in ("team_a", "team_b"):
            team_stats[ev.point_winner].points_won += 1

        if ev.action == "attack":
            ts.attack_attempts += 1
            if ev.zone_from:
                zone_origin_counts[ev.team][str(ev.zone_from)] += 1
            if ev.zone_to:
                zone_target_counts[ev.team][str(ev.zone_to)] += 1

            if p_entry:
                p_entry[1].attack_attempts += 1

            if ev.result == "kill":
                ts.kills += 1
                ts.earned_points += 1
                if p_entry:
                    p_entry[1].kills += 1
                    p_entry[1].points_contributed += 1.0
            elif ev.result == "blocked":
                ts.blocked_attacks += 1
                ts.attack_errors += 1
                if p_entry:
                    p_entry[1].attack_errors += 1
            elif ev.result == "error":
                ts.attack_errors += 1
                ts.unforced_errors_committed += 1
                if p_entry:
                    p_entry[1].attack_errors += 1

        elif ev.action == "serve":
            ts.serve_attempts += 1
            if ev.zone_to:
                zone_target_counts[ev.team][str(ev.zone_to)] += 1
            if p_entry:
                p_entry[1].serve_attempts += 1

            if ev.result == "ace":
                ts.aces += 1
                ts.earned_points += 1
                if p_entry:
                    p_entry[1].aces += 1
                    p_entry[1].points_contributed += 1.0
            elif ev.result == "error":
                ts.service_errors += 1
                ts.unforced_errors_committed += 1
                if p_entry:
                    p_entry[1].service_errors += 1

        elif ev.action == "receive":
            ts.receptions += 1
            weight = PASS_WEIGHTS.get(ev.result, 1.0)
            pass_weighted_sum[ev.team] += weight
            if ev.result == "pass_3":
                ts.pass_3_count += 1
            elif ev.result == "pass_2":
                ts.pass_2_count += 1
            elif ev.result == "pass_1":
                ts.pass_1_count += 1
            else:
                ts.pass_0_count += 1

            if p_entry:
                pkey, pline = p_entry
                pline.receptions += 1
                player_pass_sum[pkey] += weight

        elif ev.action == "set":
            if ev.result == "assist":
                ts.assists += 1
                if p_entry:
                    p_entry[1].assists += 1
            elif ev.result == "error":
                ts.unforced_errors_committed += 1

        elif ev.action == "block":
            if ev.result == "stuff_block":
                ts.stuff_blocks += 1
                ts.earned_points += 1
                if p_entry:
                    p_entry[1].stuff_blocks += 1
                    p_entry[1].points_contributed += 1.0
            elif ev.result == "block_touch":
                ts.block_touches += 1
                if p_entry:
                    p_entry[1].block_touches += 1
            elif ev.result == "error":
                ts.unforced_errors_committed += 1

        elif ev.action == "dig":
            if ev.result in ("dig_success", "in_play"):
                ts.digs += 1
                if p_entry:
                    p_entry[1].digs += 1

        elif ev.action in ("fault", "freeball") and ev.result == "error":
            ts.unforced_errors_committed += 1

    # Sideout %, First-ball sideout, Break point %, and Longest scoring run
    by_rally_events: dict[tuple[int, int], list[TaggedEvent]] = defaultdict(list)
    for ev in normalized_events:
        by_rally_events[(ev.set_number, ev.rally_number)].append(ev)

    current_streak_team: TeamId | None = None
    current_streak_len = 0
    longest_run: dict[TeamId, int] = {"team_a": 0, "team_b": 0}

    for rally in rallies:
        winner = rally.point_winner
        server = rally.serving_team
        if winner in ("team_a", "team_b"):
            if winner == current_streak_team:
                current_streak_len += 1
            else:
                current_streak_team = winner
                current_streak_len = 1
            longest_run[winner] = max(longest_run[winner], current_streak_len)

        if server in ("team_a", "team_b") and winner in ("team_a", "team_b"):
            receiver: TeamId = "team_b" if server == "team_a" else "team_a"
            team_stats[receiver].sideout_opportunities += 1
            if winner == receiver:
                team_stats[receiver].sideouts_won += 1
                # Check if first attack by receiving team was a kill (first-ball sideout)
                r_events = by_rally_events[(rally.set_number, rally.rally_number)]
                rec_attacks = [e for e in r_events if e.team == receiver and e.action == "attack"]
                if len(rec_attacks) == 1 and rec_attacks[0].result == "kill":
                    team_stats[receiver].first_ball_sideouts += 1
            elif winner == server:
                team_stats[server].break_points_won += 1

    # Finalize derived percentages
    for tid in ("team_a", "team_b"):
        ts = team_stats[tid]
        ts.longest_run = longest_run[tid]
        ts.zone_attack_distribution = zone_origin_counts[tid]
        ts.zone_target_distribution = zone_target_counts[tid]

        if ts.attack_attempts > 0:
            ts.hitting_pct = round((ts.kills - ts.attack_errors) / ts.attack_attempts, 3)
            ts.kill_pct = round((ts.kills / ts.attack_attempts) * 100.0, 1)
        if ts.serve_attempts > 0:
            ts.ace_pct = round((ts.aces / ts.serve_attempts) * 100.0, 1)
            ts.serve_in_pct = round(((ts.serve_attempts - ts.service_errors) / ts.serve_attempts) * 100.0, 1)
            ts.break_point_pct = round((ts.break_points_won / ts.serve_attempts) * 100.0, 1)
        if ts.receptions > 0:
            ts.pass_rating = round(pass_weighted_sum[tid] / ts.receptions, 2)
        if ts.sideout_opportunities > 0:
            ts.sideout_pct = round((ts.sideouts_won / ts.sideout_opportunities) * 100.0, 1)

    player_lines: list[PlayerStatLine] = []
    for key, pline in player_map.items():
        if pline.attack_attempts > 0:
            pline.hitting_pct = round((pline.kills - pline.attack_errors) / pline.attack_attempts, 3)
        if pline.receptions > 0:
            pline.pass_rating = round(player_pass_sum[key] / pline.receptions, 2)
        player_lines.append(pline)

    player_lines.sort(key=lambda p: (p.team, -p.points_contributed, -p.digs, -p.assists, p.player))

    return (
        normalized_events,
        rallies,
        team_stats["team_a"],
        team_stats["team_b"],
        player_lines,
    )


def enrich_session_with_stats(session: MatchAnalysisSession) -> MatchAnalysisSession:
    """Recompute all rallies, team stats, and player stats on a MatchAnalysisSession."""
    events, rallies, stats_a, stats_b, players = compute_match_statistics(session.events)
    return session.model_copy(
        update={
            "events": events,
            "rallies": rallies,
            "stats_team_a": stats_a,
            "stats_team_b": stats_b,
            "player_stats": players,
        }
    )
