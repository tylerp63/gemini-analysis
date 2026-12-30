from __future__ import annotations

import math
from pathlib import Path

import av
from PIL import Image, ImageDraw, ImageFont

from backend.demo_data import get_demo_session
from backend.models import TaggedEvent

# Court coordinates in 960x540 frame:
# Near court (Team A - Pacific Coast VC, Deep Teal): bottom half of court trapezoid/rectangle
# Far court (Team B - Sierra Ridge VC, Terracotta Red): top half of court
WIDTH, HEIGHT = 960, 540
FPS = 15
DURATION_SEC = 48

# Top-down angled broadcast court bounding box
COURT_LEFT, COURT_RIGHT = 250, 710
COURT_TOP, COURT_BOTTOM = 78, 486
NET_Y = (COURT_TOP + COURT_BOTTOM) // 2  # 282

# Standard Volleyball Zones (1..6) mapped to (x, y) pixel centers for Near (team_a) and Far (team_b)
# Near court faces UP toward NET_Y:
# Front row (near net): Z4 (left), Z3 (mid), Z2 (right)
# Back row (near baseline): Z5 (left), Z6 (mid), Z1 (right)
NEAR_ZONES: dict[int, tuple[int, int]] = {
    4: (325, 332),
    3: (480, 332),
    2: (635, 332),
    5: (325, 434),
    6: (480, 434),
    1: (635, 434),
}

# Far court faces DOWN toward NET_Y (mirrored 180 degrees!):
# Front row (near net): Z2 (left in camera), Z3 (mid), Z4 (right in camera)
# Back row (far baseline): Z1 (left in camera), Z6 (mid), Z5 (right in camera)
FAR_ZONES: dict[int, tuple[int, int]] = {
    2: (325, 232),
    3: (480, 232),
    4: (635, 232),
    1: (325, 130),
    6: (480, 130),
    5: (635, 130),
}


# Who stands where when nobody is playing the ball. Liberos wear white.
NEAR_JERSEYS = {1: "9", 2: "7", 3: "14", 4: "12", 5: "6", 6: "2"}
FAR_JERSEYS = {1: "10", 2: "21", 3: "11", 4: "8", 5: "3", 6: "15"}
LIBEROS = {"team_a": "2", "team_b": "3"}


def _jerseys(team: str, current: TaggedEvent | None) -> dict[int, str]:
    """Jersey per zone, with the player on the ball in the zone they play it from.

    The two players swap places, so a number never shows twice.
    """
    spots = dict(NEAR_JERSEYS if team == "team_a" else FAR_JERSEYS)
    if current and current.team == team and current.player and current.zone_from:
        number = current.player.split()[0].lstrip("#")
        usual = next((z for z, n in spots.items() if n == number), None)
        if usual is not None:
            spots[usual] = spots[current.zone_from]
        spots[current.zone_from] = number
    return spots


def _zone_xy(team: str, zone: int | None, is_target: bool, action: str) -> tuple[int, int]:
    z = zone if zone in (1, 2, 3, 4, 5, 6) else 6
    # For attacks, serves, stuff_blocks, and freeballs, zone_to is on the OPPONENT'S court!
    # For receives, sets, and digs, zone_to is on the SAME team's court!
    crosses_net = action in ("serve", "attack", "block", "freeball")
    target_team = team
    if is_target and crosses_net:
        target_team = "team_b" if team == "team_a" else "team_a"
    lookup = NEAR_ZONES if target_team == "team_a" else FAR_ZONES
    return lookup[z]


def ensure_demo_video(output_path: Path) -> Path:
    """Generate a crisp 48-second playable MP4 volleyball tactical court film matching get_demo_session()."""
    if output_path.exists() and output_path.stat().st_size > 10_000:
        return output_path

    output_path.parent.mkdir(parents=True, exist_ok=True)
    session = get_demo_session()
    events: list[TaggedEvent] = session.events

    try:
        font_sm = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 13)
        font_md = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 16)
        font_lg = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 22)
    except Exception:
        font_sm = ImageFont.load_default()
        font_md = font_sm
        font_lg = font_sm

    container = av.open(str(output_path), mode="w")
    stream = container.add_stream("libx264", rate=FPS)
    stream.width = WIDTH
    stream.height = HEIGHT
    stream.pix_fmt = "yuv420p"
    stream.options = {"preset": "ultrafast", "crf": "25"}

    total_frames = DURATION_SEC * FPS

    for frame_idx in range(total_frames):
        t = frame_idx / FPS
        img = Image.new("RGB", (WIDTH, HEIGHT), (17, 24, 34))
        draw = ImageDraw.Draw(img)

        # Arena floor surround
        draw.rectangle([170, 40, 790, 520], fill=(26, 38, 52))
        # Hardwood court
        draw.rectangle([COURT_LEFT, COURT_TOP, COURT_RIGHT, COURT_BOTTOM], fill=(214, 158, 94), outline=(248, 250, 252), width=3)
        # Inner court shading for contrast
        draw.rectangle([COURT_LEFT + 3, COURT_TOP + 3, COURT_RIGHT - 3, NET_Y - 2], fill=(203, 146, 82))

        # 3-meter attack lines
        attack_offset = 68
        draw.line([COURT_LEFT, NET_Y - attack_offset, COURT_RIGHT, NET_Y - attack_offset], fill=(255, 255, 255), width=2)
        draw.line([COURT_LEFT, NET_Y + attack_offset, COURT_RIGHT, NET_Y + attack_offset], fill=(255, 255, 255), width=2)

        # Subtle zone numbers
        for z, (zx, zy) in FAR_ZONES.items():
            draw.text((zx - 5, zy - 7), f"Z{z}", fill=(168, 114, 58), font=font_sm)
        for z, (zx, zy) in NEAR_ZONES.items():
            draw.text((zx - 5, zy - 7), f"Z{z}", fill=(176, 122, 64), font=font_sm)

        # Net & standards
        draw.line([COURT_LEFT - 18, NET_Y, COURT_RIGHT + 18, NET_Y], fill=(241, 245, 249), width=5)
        draw.ellipse([COURT_LEFT - 24, NET_Y - 6, COURT_LEFT - 12, NET_Y + 6], fill=(225, 29, 72))
        draw.ellipse([COURT_RIGHT + 12, NET_Y - 6, COURT_RIGHT + 24, NET_Y + 6], fill=(225, 29, 72))

        # Determine active / latest event at time t
        past_events = [e for e in events if e.timestamp_seconds <= t]
        future_events = [e for e in events if e.timestamp_seconds > t]
        current_ev = past_events[-1] if past_events else None
        next_ev = future_events[0] if future_events else None

        score_a = current_ev.score_team_a if current_ev else 0
        score_b = current_ev.score_team_b if current_ev else 0
        rally_no = current_ev.rally_number if current_ev else 1

        # Draw 6 players per side with subtle dynamic drift toward active ball contact
        jerseys = _jerseys("team_a", current_ev)
        for z, (px, py) in NEAR_ZONES.items():
            jx, jy = px, py
            j_num = jerseys[z]
            libero = j_num == LIBEROS["team_a"]
            is_active_player = bool(current_ev and current_ev.team == "team_a" and current_ev.zone_from == z and (t - current_ev.timestamp_seconds) < 1.3)
            radius = 15 if is_active_player else 12
            fill_col = (241, 245, 249) if libero else (0, 140, 132)
            text_col = (15, 23, 42) if libero else (255, 255, 255)
            if is_active_player:
                draw.ellipse([jx - 21, jy - 21, jx + 21, jy + 21], outline=(94, 234, 212), width=3)
            draw.ellipse([jx - radius, jy - radius, jx + radius, jy + radius], fill=fill_col, outline=(15, 23, 42), width=2)
            draw.text((jx - (7 if len(j_num) > 1 else 4), jy - 7), j_num, fill=text_col, font=font_sm)

        jerseys = _jerseys("team_b", current_ev)
        for z, (px, py) in FAR_ZONES.items():
            jx, jy = px, py
            j_num = jerseys[z]
            libero = j_num == LIBEROS["team_b"]
            is_active_player = bool(current_ev and current_ev.team == "team_b" and current_ev.zone_from == z and (t - current_ev.timestamp_seconds) < 1.3)
            radius = 15 if is_active_player else 12
            fill_col = (241, 245, 249) if libero else (176, 20, 69)
            text_col = (15, 23, 42) if libero else (255, 255, 255)
            if is_active_player:
                draw.ellipse([jx - 21, jy - 21, jx + 21, jy + 21], outline=(253, 164, 175), width=3)
            draw.ellipse([jx - radius, jy - radius, jx + radius, jy + radius], fill=fill_col, outline=(15, 23, 42), width=2)
            draw.text((jx - (7 if len(j_num) > 1 else 4), jy - 7), j_num, fill=text_col, font=font_sm)

        # Animate volleyball trajectory for active contact
        if current_ev and (t - current_ev.timestamp_seconds) <= 1.8:
            sx, sy = _zone_xy(current_ev.team, current_ev.zone_from, False, current_ev.action)
            if current_ev.action == "serve":
                sy = COURT_BOTTOM + 16 if current_ev.team == "team_a" else COURT_TOP - 16
            ex, ey = _zone_xy(current_ev.team, current_ev.zone_to, True, current_ev.action)
            if next_ev and next_ev.rally_number == current_ev.rally_number and (next_ev.timestamp_seconds - current_ev.timestamp_seconds) <= 1.6:
                dur = max(0.25, next_ev.timestamp_seconds - current_ev.timestamp_seconds)
            else:
                dur = 0.95
            prog = min(1.0, max(0.0, (t - current_ev.timestamp_seconds) / dur))
            bx = int(sx + (ex - sx) * prog)
            arc = math.sin(prog * math.pi) * (26 if current_ev.action in ("serve", "set", "receive", "dig") else 10)
            by = int(sy + (ey - sy) * prog - arc)

            # Trajectory trail
            draw.line([sx, sy, bx, by], fill=(250, 204, 21), width=3)
            # Shadow + Volleyball
            draw.ellipse([bx - 8, by + int(arc) - 4, bx + 8, by + int(arc) + 4], fill=(90, 65, 35))
            draw.ellipse([bx - 10, by - 10, bx + 10, by + 10], fill=(254, 240, 138), outline=(15, 23, 42), width=2)
            draw.arc([bx - 8, by - 8, bx + 8, by + 8], 20, 190, fill=(37, 99, 235), width=2)

        # Broadcast Top-Left Scorebug
        draw.rounded_rectangle([18, 18, 240, 108], radius=8, fill=(15, 23, 42), outline=(51, 65, 85), width=2)
        draw.text((30, 24), f"SET 1  •  RALLY {rally_no}", fill=(148, 163, 184), font=font_sm)
        draw.rectangle([28, 46, 34, 66], fill=(20, 184, 166))
        draw.text((42, 47), "PCV  Pacific", fill=(248, 250, 252), font=font_md)
        draw.text((212, 45), str(score_a), fill=(94, 234, 212), font=font_lg)
        draw.rectangle([28, 74, 34, 94], fill=(225, 29, 72))
        draw.text((42, 75), "SRV  Sierra", fill=(248, 250, 252), font=font_md)
        draw.text((212, 73), str(score_b), fill=(253, 164, 175), font=font_lg)

        # Top-Right Clock & Feed Badge
        mm = int(t) // 60
        ss = int(t) % 60
        draw.rounded_rectangle([742, 18, 940, 56], radius=8, fill=(15, 23, 42), outline=(51, 65, 85), width=2)
        draw.text((756, 29), f"SCOUT CAM  {mm:02d}:{ss:02d}", fill=(226, 232, 240), font=font_md)

        # Bottom Lower-Third Live Contact Banner
        if current_ev and (t - current_ev.timestamp_seconds) < 2.2:
            banner_col = (13, 148, 136) if current_ev.team == "team_a" else (190, 18, 60)
            draw.rounded_rectangle([20, 494, 940, 530], radius=6, fill=(15, 23, 42), outline=banner_col, width=2)
            tag_badge = f"{current_ev.action.upper()} • {current_ev.result.upper().replace('_', ' ')}"
            team_code = "PCV" if current_ev.team == "team_a" else "SRV"
            p_txt = f" {current_ev.player}" if current_ev.player else ""
            draw.text((34, 504), f"[{team_code}{p_txt}] {tag_badge}: {current_ev.description[:76]}", fill=(248, 250, 252), font=font_sm)

        video_frame = av.VideoFrame.from_image(img)
        for packet in stream.encode(video_frame):
            container.mux(packet)

    for packet in stream.encode():
        container.mux(packet)
    container.close()
    return output_path
