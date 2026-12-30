import json

import pytest

from worker import eval as evaluation

from .fake_gemini import FakeGemini, match_player

URL = "https://www.youtube.com/watch?v=abcdefghijk"
ARGUMENTS = [URL, "--start", "10:00", "--end", "15:00", "--max-usd"]
TIMES = [(650, "a"), (700, "b"), (750, "a")]


def test_prints_rallies_score_and_cost(monkeypatch, capsys, tmp_path):
    monkeypatch.setenv("GEMINI_API_KEY", "dummy")
    out = tmp_path / "out.json"
    with FakeGemini(match_player(TIMES)) as fake:
        assert evaluation.main([*ARGUMENTS, "2", "--json", str(out)], base_url=fake.url) == 0
    text = capsys.readouterr().out
    assert "Rally 3  12:30-12:34  point: Team A  2-1" in text
    assert "Set 1: Team A 2 - 1 Team B" in text
    assert "Tokens: input 3,000 (cached 0), output 600, thinking 150" in text
    assert "Cost: $0.0203 of a $2.00 cap" in text
    assert len(json.loads(out.read_text())["result"]["events"]) == 9


def test_a_small_cap_sends_nothing(monkeypatch, capsys):
    monkeypatch.setenv("GEMINI_API_KEY", "dummy")
    with FakeGemini(match_player(TIMES)) as fake:
        assert evaluation.main([*ARGUMENTS, "0.01"], base_url=fake.url) == 1
        assert fake.requests == []
    assert "Cost: $0.0000" in capsys.readouterr().out


def test_a_proxy_can_supply_the_key(monkeypatch, capsys):
    """The placeholder goes out in x-goog-api-key through the proxy from the environment, which swaps it."""
    monkeypatch.setenv("GEMINI_API_KEY", "placeholder")
    with FakeGemini(match_player(TIMES), real_key="the-real-key") as proxy:
        for name in ("HTTP_PROXY", "http_proxy"):
            monkeypatch.setenv(name, proxy.url)
        for name in ("NO_PROXY", "no_proxy"):
            monkeypatch.setenv(name, "")
        # Nothing answers at this name. The request only works because it goes to the proxy.
        assert evaluation.main([*ARGUMENTS, "2"], base_url="http://gemini.invalid") == 0
        assert set(proxy.keys) == {"placeholder"}
        assert all(path.startswith("http://gemini.invalid/") for path in proxy.paths)
    captured = capsys.readouterr()
    assert "the-real-key" not in captured.out + captured.err


def test_needs_a_key(capsys):
    assert evaluation.main([*ARGUMENTS, "2"]) == 2


@pytest.mark.parametrize(
    "arguments",
    [
        [URL, "--end", "5:00"],
        [URL, "--end", "5:00", "--max-usd", "0"],
        [URL, "--start", "5:00", "--end", "5:00", "--max-usd", "1"],
        ["https://example.com/video", "--end", "5:00", "--max-usd", "1"],
    ],
)
def test_bad_arguments(arguments):
    with pytest.raises(SystemExit):
        evaluation.main(arguments)
