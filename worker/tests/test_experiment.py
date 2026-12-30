import json

import pytest

from worker import experiment
from worker.experiment import Contact, Point, read_answers, score
from worker.prompts import LISTEN_RULE

from .fake_gemini import FakeGemini, match_player

URL = "https://www.youtube.com/watch?v=abcdefghijk"
CLIP = ["run", URL, "--start", "10:00", "--end", "15:00", "--out"]
TIMES = [(650, "a"), (700, "b"), (750, "a")]
HEADER = "time,team,player,action,result,point_winner\n"


def contact(t, team="team_a", player="12", action="serve", result="in_play"):
    return Contact(t, team, player, action, result)


def test_counts_found_missed_extra_and_wrong():
    marked = [contact(10), contact(20, player="7"), contact(30, player=None), contact(40), contact(50)]
    tagged = [
        contact(11, result="ace"),
        contact(20, player="1"),
        contact(31, player="9"),
        contact(40, player=None),
        contact(50, team="team_b"),
        contact(90),
    ]
    points = [Point(12, "team_a"), Point(45, "team_b"), Point(80, "team_a")]
    result = score((marked, points), (tagged, [Point(14, "team_a"), Point(45, "team_a")]))
    assert (result.marked, result.found, result.extra) == (5, 4, 2)
    assert (result.numbered, result.player_right, result.player_blank) == (3, 1, 1)
    assert result.result_right == 3
    assert (result.points, result.points_right) == (3, 1)


def test_one_tag_cannot_count_twice_and_the_closest_wins():
    result = score(([contact(10, player="1"), contact(12, player="2")], []), ([contact(12, player="2")], []))
    assert (result.found, result.player_right, result.extra) == (1, 1, 0)


def test_an_undecided_point_is_not_right():
    assert score(([contact(1)], [Point(1, "team_a")]), ([contact(1)], [Point(1, None)])).points_right == 0


def test_reads_answers(tmp_path):
    path = tmp_path / "answers.csv"
    path.write_text(HEADER + "10:50,A,#012,Serve,ace,a\n,,,,,\n11:00,b,,serve,error,\n", encoding="utf-8-sig")
    contacts, points = read_answers(path)
    assert contacts == [contact(650, result="ace"), contact(660, "team_b", None, result="error")]
    assert points == [Point(650, "team_a")]


@pytest.mark.parametrize(
    "row", ["", "soon,a,1,serve,ace,", "1:00,c,1,serve,ace,", "1:00,a,1,serve,kill,", "1:00,a,1,serve,ace,x"]
)
def test_bad_answers_are_refused(tmp_path, capsys, row):
    path = tmp_path / "answers.csv"
    path.write_text(HEADER + row)
    assert experiment.main(["score", str(path), str(tmp_path)]) == 2


def test_runs_each_setting_once_then_scores(monkeypatch, capsys, tmp_path):
    monkeypatch.setenv("GEMINI_API_KEY", "dummy")
    with FakeGemini(match_player(TIMES)) as fake:
        assert experiment.main([*CLIP, str(tmp_path)], base_url=fake.url) == 0
        sent = len(fake.requests)
        assert sum(LISTEN_RULE[:40] in json.dumps(request) for request in fake.requests) == 1
        assert experiment.main([*CLIP, str(tmp_path)], base_url=fake.url) == 0
        assert len(fake.requests) == sent
    models = {
        name: json.loads((tmp_path / f"{name}.json").read_text())["usage"]["model"]
        for name in experiment.RUNS
    }
    assert models["neon"] == "gemini-4-neon"
    assert models["flash"] == "gemini-3.8-flash"

    events = json.loads((tmp_path / "neon.json").read_text())["result"]["events"]
    rows = [
        f"{int(e['t']) // 60}:{int(e['t']) % 60:02},{e['team']},{e['player'] or ''},{e['action']},"
        f"{e['result']},{e['point_winner'] or ''}"
        for e in events
    ]
    (tmp_path / "answers.csv").write_text(HEADER + "\n".join(rows))
    capsys.readouterr()
    assert experiment.main(["score", str(tmp_path / "answers.csv"), str(tmp_path)]) == 0
    assert "| neon | 9/9 (100%) | 0 |" in capsys.readouterr().out


def test_the_first_failure_stops_the_rest(monkeypatch, tmp_path):
    monkeypatch.setattr(experiment.evaluation, "main", lambda *_, **__: 1)
    assert experiment.main([*CLIP, str(tmp_path)]) == 1
    assert not list(tmp_path.glob("*.json"))
