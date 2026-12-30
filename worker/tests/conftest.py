"""Test videos. Each second has its own brightness, so a frame tells which second it came from."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

SECONDS = 40


def make_video(path: Path, *extra: str, size: str = "1280x960", rate: str = "50", audio: bool = True) -> Path:
    """Forty seconds long. The picture brightens each second and a tone plays for the first half second."""
    command = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i"]
    width, height = size.split("x")
    # The brightness is worked out for a tiny picture, which is then enlarged. That is much faster.
    command.append(
        f"color=black:s=16x16:r={rate}:d={SECONDS},format=yuv420p,geq=lum='30+5*floor(T)':cb=128:cr=128,"
        f"scale={width}:{height}:flags=neighbor,setsar=1"
    )
    if audio:
        command += ["-f", "lavfi", "-i", f"aevalsrc='0.5*sin(880*PI*t)*lt(mod(t,1),0.5)':d={SECONDS}:s=48000"]
    subprocess.run(
        [*command, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", *extra, str(path)],
        check=True,
        timeout=240,
    )
    return path


@pytest.fixture(scope="session")
def source_video(tmp_path_factory) -> Path:
    return make_video(
        tmp_path_factory.mktemp("video") / "source.mov", "-c:a", "aac", "-metadata", "location=+40.0-074.0/"
    )


@pytest.fixture(scope="session")
def silent_portrait(tmp_path_factory) -> Path:
    return make_video(
        tmp_path_factory.mktemp("video") / "portrait.mkv", size="360x642", rate="25", audio=False
    )


@pytest.fixture(autouse=True)
def no_real_services(monkeypatch):
    for name in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "GEMINI_MODEL", "WORKER_SHARED_SECRET"):
        monkeypatch.delenv(name, raising=False)
