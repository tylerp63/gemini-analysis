"""ffmpeg and ffprobe. Uploaded files are untrusted: only plain local MP4/MOV and MKV/WebM are opened."""

from __future__ import annotations

import json
import logging
import subprocess
import tempfile
import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

from .errors import JobCancelled, WorkerError

log = logging.getLogger("spf.media")

# Playlist formats could make ffmpeg open other files or addresses, so formats and protocols are limited.
_INPUT_LIMITS = ("-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm")
PROBE_TIMEOUT_SECONDS = 120
MAX_FPS = 30.0
MIN_USEFUL_SECONDS = 5.0


@dataclass(frozen=True)
class VideoInfo:
    duration: float | None
    video_index: int
    audio_index: int | None
    width: int
    height: int
    fps: float | None


def _number(value: object) -> float | None:
    try:
        number = float(str(value))
    except ValueError:
        return None
    return number if 0 < number < 1e7 else None


def _rate(value: object) -> float | None:
    top, _, bottom = str(value or "").partition("/")
    a, b = _number(top), _number(bottom or "1")
    return a / b if a and b else None


def probe(path: Path) -> VideoInfo:
    """Raises VIDEO_INVALID when the file has no readable video."""
    command = [
        "ffprobe",
        "-v",
        "error",
        *_INPUT_LIMITS,
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        "-i",
        str(path),
    ]
    try:
        done = subprocess.run(
            command, capture_output=True, timeout=PROBE_TIMEOUT_SECONDS, check=False, text=True
        )
    except subprocess.TimeoutExpired as error:
        raise WorkerError("VIDEO_INVALID", "ffprobe timed out") from error
    if done.returncode != 0:
        raise WorkerError("VIDEO_INVALID", f"ffprobe exit {done.returncode}")
    data = json.loads(done.stdout or "{}")
    streams = data.get("streams", [])
    video = next(
        (
            s
            for s in streams
            if s.get("codec_type") == "video"
            and not s.get("disposition", {}).get("attached_pic")
            and s.get("width")
            and s.get("height")
        ),
        None,
    )
    if video is None:
        raise WorkerError("VIDEO_INVALID", "no video stream")
    audio = next((s for s in streams if s.get("codec_type") == "audio" and s.get("channels")), None)
    duration = _number(data.get("format", {}).get("duration")) or _number(video.get("duration"))
    return VideoInfo(
        duration=duration,
        video_index=int(video["index"]),
        audio_index=int(audio["index"]) if audio else None,
        width=int(video["width"]),
        height=int(video["height"]),
        fps=_rate(video.get("avg_frame_rate")),
    )


def run_ffmpeg(
    arguments: Sequence[str],
    *,
    expected_seconds: float | None = None,
    on_progress: Callable[[float], None] = lambda fraction: None,
    cancelled: threading.Event | None = None,
    timeout: float,
) -> None:
    """Runs ffmpeg, reports the finished fraction, and stops it when the job is cancelled."""
    command = [
        "ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-nostats",
        "-progress", "pipe:1", *arguments,
    ]  # fmt: skip
    expired = threading.Event()
    with tempfile.TemporaryFile() as errors_file:
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors_file, text=True)

        def stop() -> None:
            expired.set()
            process.kill()

        timer = threading.Timer(timeout, stop)
        timer.daemon = True
        timer.start()
        try:
            assert process.stdout is not None
            for line in process.stdout:
                if cancelled and cancelled.is_set():
                    raise JobCancelled
                key, _, value = line.strip().partition("=")
                if key == "out_time_us" and expected_seconds and value.lstrip("-").isdigit():
                    on_progress(min(1.0, max(0.0, int(value) / 1e6 / expected_seconds)))
            code = process.wait()
        finally:
            timer.cancel()
            if process.poll() is None:
                process.kill()
                process.wait()
        if expired.is_set():
            raise WorkerError("INTERNAL", "ffmpeg timed out")
        if code != 0:
            errors_file.seek(0)
            tail = errors_file.read()[-1500:].decode("utf-8", "replace")
            log.error("ffmpeg exit %s: %s", code, tail)
            full = "No space left" in tail or code < 0
            raise WorkerError("INTERNAL" if full else "VIDEO_INVALID", f"ffmpeg exit {code}")


def transcode_timeout(length: float) -> float:
    """Seconds allowed for re-encoding `length` seconds of video: from half an hour to four hours."""
    return min(4 * 3600.0, max(1800.0, 3 * length))


# Fits the picture in 720p without enlarging it. Portrait video keeps its shape. Sizes must be even.
_SCALE = "scale=w='if(gte(iw,ih),-2,trunc(min(720,iw)/2)*2)':h='if(gte(iw,ih),trunc(min(720,ih)/2)*2,-2)'"
_ENCODE = (
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-pix_fmt", "yuv420p",
)  # fmt: skip
_AUDIO = ("-c:a", "aac", "-b:a", "96k", "-ac", "2", "-ar", "48000")
# Removes location, device and chapter data from the owner's file.
_CLEAN = ("-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn", "-movflags", "+faststart")


def make_playback(
    source: Path,
    output: Path,
    info: VideoInfo,
    start: float,
    end: float,
    *,
    on_progress: Callable[[float], None] = lambda fraction: None,
    cancelled: threading.Event | None = None,
) -> float:
    """Cuts the window and makes a 720p H.264 MP4. Second 0 of the result is `start` in the source.

    Returns the length of the result. Raises WINDOW_INVALID when the window is not inside the video.
    """
    if info.duration is not None:
        if start > info.duration - MIN_USEFUL_SECONDS:
            raise WorkerError("WINDOW_INVALID", "the window starts after the video ends")
        end = min(end, info.duration)
    length = end - start
    fps = min(info.fps or MAX_FPS, MAX_FPS)
    maps = ["-map", f"0:{info.video_index}"]
    if info.audio_index is not None:
        maps += ["-map", f"0:{info.audio_index}"]
    run_ffmpeg(
        [
            *_INPUT_LIMITS,
            # Before -i and with re-encoding, the seek is exact to the frame.
            "-ss", f"{start:.3f}", "-i", str(source), "-t", f"{length:.3f}",
            *maps,
            # `start_time=0` keeps second 0 fixed even if the first frame comes late.
            "-vf", f"fps={fps:.4f}:start_time=0,{_SCALE},setsar=1",
            "-af", "aresample=async=1:first_pts=0",
            *_ENCODE, "-crf", "23", "-maxrate", "4000k", "-bufsize", "8000k", "-g", "60",
            *_AUDIO, *_CLEAN,
            str(output),
        ],
        expected_seconds=length,
        on_progress=on_progress,
        cancelled=cancelled,
        timeout=transcode_timeout(length),
    )  # fmt: skip
    if not output.exists() or output.stat().st_size == 0:
        raise WorkerError("WINDOW_INVALID", "nothing was in the window")
    try:
        made = probe(output)
    except WorkerError as error:
        raise WorkerError("WINDOW_INVALID", "nothing was in the window") from error
    if (made.duration or 0) < MIN_USEFUL_SECONDS:
        raise WorkerError("WINDOW_INVALID", "almost nothing was in the window")
    return float(made.duration or 0)


def make_analysis_copy(
    playback: Path,
    output: Path,
    duration: float,
    max_bytes: int,
    *,
    cancelled: threading.Event | None = None,
) -> Path:
    """The playback file itself if it fits the size limit, else a smaller copy with the same timing."""
    if playback.stat().st_size <= max_bytes:
        return playback
    audio_kbps = 64
    video_kbps = int(max_bytes * 8 * 0.85 / duration / 1000) - audio_kbps
    if video_kbps < 100:
        raise WorkerError("INTERNAL", "the video is too long for one file")
    run_ffmpeg(
        [
            *_INPUT_LIMITS, "-i", str(playback), "-map", "0:v:0", "-map", "0:a:0?",
            *_ENCODE, "-b:v", f"{video_kbps}k", "-maxrate", f"{video_kbps}k", "-bufsize", f"{video_kbps}k",
            "-c:a", "aac", "-b:a", f"{audio_kbps}k", "-ac", "1", *_CLEAN, str(output),
        ],
        cancelled=cancelled,
        timeout=transcode_timeout(duration),
    )  # fmt: skip
    if output.stat().st_size > max_bytes:
        raise WorkerError("INTERNAL", "the analysis copy is still too large")
    return output


def cut_highlights(
    playback: Path,
    output: Path,
    clips: Sequence[tuple[float, float]],
    *,
    on_progress: Callable[[float], None] = lambda fraction: None,
    cancelled: threading.Event | None = None,
) -> float:
    """Joins clips, given in playback seconds, in the order they come. Returns the total length."""
    info = probe(playback)
    limit = info.duration or float("inf")
    usable = [(start, min(end, limit)) for start, end in clips]
    usable = [(start, end) for start, end in usable if end - start >= 0.1]
    if not usable:
        raise WorkerError("WINDOW_INVALID", "no clip is inside the video")
    inputs: list[str] = []
    chains: list[str] = []
    labels = ""
    has_audio = info.audio_index is not None
    for i, (start, end) in enumerate(usable):
        length = f"{end - start:.3f}"
        inputs += [*_INPUT_LIMITS, "-ss", f"{start:.3f}", "-t", length, "-i", str(playback)]
        chains.append(f"[{i}:{info.video_index}]setpts=PTS-STARTPTS,setsar=1[v{i}]")
        labels += f"[v{i}]"
        if has_audio:
            # Padding keeps sound and picture together from one clip to the next.
            chains.append(f"[{i}:{info.audio_index}]asetpts=PTS-STARTPTS,apad,atrim=duration={length}[a{i}]")
            labels += f"[a{i}]"
    chains.append(f"{labels}concat=n={len(usable)}:v=1:a={int(has_audio)}[v]{'[a]' * has_audio}")
    total = sum(end - start for start, end in usable)
    run_ffmpeg(
        [
            *inputs, "-filter_complex", ";".join(chains), "-map", "[v]",
            *(["-map", "[a]"] if has_audio else []),
            *_ENCODE, "-crf", "21", *_AUDIO, *_CLEAN, str(output),
        ],
        expected_seconds=total,
        on_progress=on_progress,
        cancelled=cancelled,
        timeout=3600,
    )  # fmt: skip
    return probe(output).duration or total
