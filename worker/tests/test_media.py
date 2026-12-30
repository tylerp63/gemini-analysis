"""Real ffmpeg on generated video."""

import json
import subprocess
import threading

import pytest

from worker.errors import JobCancelled, WorkerError
from worker.media import cut_highlights, make_analysis_copy, make_playback, probe, transcode_timeout

from .conftest import SECONDS, make_video


def luma(path, at: float) -> float:
    """Mean brightness of the frame at a time."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", f"{at:.3f}", "-i", str(path), "-frames:v", "1",
         "-vf", "scale=16:16", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
        check=True, capture_output=True,
    ).stdout  # fmt: skip
    # Undo the change from limited to full range.
    return 16 + sum(raw) / len(raw) * 219 / 255


def second_at(path, at: float) -> int:
    return round((luma(path, at) - 30) / 5)


def loudness(path, start: float, length: float) -> float:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", str(start), "-t", str(length), "-i", str(path),
         "-ac", "1", "-f", "s16le", "-"],
        check=True, capture_output=True,
    ).stdout  # fmt: skip
    values = memoryview(raw).cast("h")
    return sum(map(abs, values)) / max(1, len(values))


def streams(path) -> dict:
    done = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
        check=True, capture_output=True,
    )  # fmt: skip
    return json.loads(done.stdout)


@pytest.fixture(scope="module")
def playback(source_video, tmp_path_factory):
    path = tmp_path_factory.mktemp("out") / "playback.mp4"
    seen: list[float] = []
    length = make_playback(source_video, path, probe(source_video), 7.5, 27.5, on_progress=seen.append)
    assert length == pytest.approx(20, abs=0.1)
    assert seen
    assert seen == sorted(seen)
    return path


def test_probe(source_video, silent_portrait):
    info = probe(source_video)
    assert info.duration == pytest.approx(SECONDS, abs=0.1)
    assert (info.width, info.height, info.fps) == (1280, 960, 50)
    assert info.audio_index is not None
    assert probe(silent_portrait).audio_index is None


def test_playback_starts_exactly_at_the_window(playback):
    # Playback second p shows source second p + 7.5. Check both sides of second boundaries.
    for p in (0.0, 0.4, 0.6, 5.4, 5.6, 12.4, 12.6, 19.4, 19.6):
        assert second_at(playback, p) == int(p + 7.5), p


def test_playback_sound_stays_in_step(playback):
    # The tone plays while the source time is within the first half of a second: playback 0.5 to 1.0.
    assert loudness(playback, 10.6, 0.3) > 20 * max(1, loudness(playback, 10.1, 0.3))


def test_playback_format(playback, source_video):
    data = streams(playback)
    video, audio = data["streams"]
    assert (video["codec_name"], video["pix_fmt"], video["height"]) == ("h264", "yuv420p", 720)
    assert video["avg_frame_rate"] == "30/1"
    assert audio["codec_name"] == "aac"
    assert "+40.0-074.0" in json.dumps(streams(source_video))
    assert "+40.0-074.0" not in json.dumps(data)
    head = playback.read_bytes()
    assert head.index(b"moov") < head.index(b"mdat")


def test_portrait_without_sound_is_not_enlarged(silent_portrait, tmp_path):
    out = tmp_path / "out.mp4"
    make_playback(silent_portrait, out, probe(silent_portrait), 0, 10)
    (video,) = streams(out)["streams"]
    assert (video["width"], video["height"]) == (360, 642)


def test_the_window_is_cut_at_the_end_of_the_video(source_video, tmp_path):
    length = make_playback(source_video, tmp_path / "out.mp4", probe(source_video), 30, 500)
    assert length == pytest.approx(10, abs=0.1)


def test_a_window_past_the_end(source_video, tmp_path):
    with pytest.raises(WorkerError) as caught:
        make_playback(source_video, tmp_path / "out.mp4", probe(source_video), 100, 200)
    assert caught.value.code == "WINDOW_INVALID"


def test_files_that_are_not_video(tmp_path):
    text = tmp_path / "source"
    text.write_text("hello")
    playlist = tmp_path / "list.m3u8"
    playlist.write_text("#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/a.ts\n#EXT-X-ENDLIST\n")
    concat = tmp_path / "concat"
    concat.write_text("ffconcat version 1.0\nfile /etc/passwd\n")
    sound = tmp_path / "sound.mp4"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=d=2", "-c:a", "aac", str(sound)], check=True
    )
    for path in (text, playlist, concat, sound):
        with pytest.raises(WorkerError) as caught:
            probe(path)
        assert caught.value.code == "VIDEO_INVALID"


def test_a_cancelled_job_stops_ffmpeg(source_video, tmp_path):
    cancelled = threading.Event()
    cancelled.set()
    with pytest.raises(JobCancelled):
        make_playback(source_video, tmp_path / "x.mp4", probe(source_video), 0, 40, cancelled=cancelled)


def test_the_time_limit_follows_the_window(source_video, tmp_path, monkeypatch):
    assert [transcode_timeout(minutes * 60) for minutes in (1, 10, 60, 150)] == [1800, 1800, 10_800, 14_400]
    monkeypatch.setattr("worker.media.transcode_timeout", lambda length: 0.001 * length)
    with pytest.raises(WorkerError) as caught:
        make_playback(source_video, tmp_path / "x.mp4", probe(source_video), 0, 40)
    assert caught.value.detail == "ffmpeg timed out"


def test_analysis_copy_only_when_needed(playback, tmp_path):
    assert make_analysis_copy(playback, tmp_path / "a.mp4", 20, 10**9) == playback


def test_analysis_copy_fits_and_keeps_time(tmp_path):
    noisy = tmp_path / "noisy.mp4"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=20,noise=alls=60:allf=t",
         "-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", str(noisy)],
        check=True,
    )  # fmt: skip
    limit = 2_000_000
    assert noisy.stat().st_size > limit
    copy = make_analysis_copy(noisy, tmp_path / "copy.mp4", 20, limit)
    assert copy.stat().st_size <= limit
    assert probe(copy).duration == pytest.approx(20, abs=0.1)


def test_highlights_join_the_right_moments(playback, tmp_path):
    out = tmp_path / "highlight.mp4"
    # Playback 3.5, 10.5 and 0.5 are the starts of source seconds 11, 18 and 8.
    length = cut_highlights(playback, out, [(3.5, 5.5), (10.5, 12.5), (0.5, 1.5)])
    assert length == pytest.approx(5, abs=0.15)
    assert [second_at(out, t) for t in (0.5, 1.5, 2.5, 3.5, 4.5)] == [11, 12, 18, 19, 8]
    for start in range(5):
        assert loudness(out, start + 0.1, 0.3) > 10 * max(1, loudness(out, start + 0.6, 0.3)), start


def test_highlights_without_sound_and_past_the_end(silent_portrait, tmp_path):
    source = tmp_path / "playback.mp4"
    make_playback(silent_portrait, source, probe(silent_portrait), 0, 10)
    out = tmp_path / "out.mp4"
    assert cut_highlights(source, out, [(8, 20), (50, 60)]) == pytest.approx(2, abs=0.1)
    with pytest.raises(WorkerError) as caught:
        cut_highlights(source, out, [(50, 60)])
    assert caught.value.code == "WINDOW_INVALID"


def test_forty_highlight_clips(playback, tmp_path):
    out = tmp_path / "out.mp4"
    clips = [(i * 0.45, i * 0.45 + 0.5) for i in range(40)]
    assert cut_highlights(playback, out, clips) == pytest.approx(20, abs=0.7)


def test_webm(tmp_path):
    path = make_video(tmp_path / "in.mp4", size="320x180", rate="10", audio=False)
    webm = tmp_path / "in.webm"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-t", "12", "-c:v", "libvpx", str(webm)], check=True
    )
    out = tmp_path / "out.mp4"
    make_playback(webm, out, probe(webm), 5.5, 11.5)
    assert second_at(out, 0.7) == 6
