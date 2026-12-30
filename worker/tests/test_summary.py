from worker.merge import build_match
from worker.summary import check_summary
from worker.totals import summary_facts

from .helpers import play

FACTS = {
    "sets": [{"set": 1, "team_a": 25, "team_b": 20}],
    "teams": {"team_a": {"kills": 14, "hitting_pct": 0.312, "players": [{"player": "#12", "kills": 9}]}},
}


def notes(**fields):
    return {
        "headline": "Team A won set 1 25-20.",
        "team_a_strengths": [],
        "team_b_strengths": [],
        "key_adjustments": [],
        "match_notes": "",
        **fields,
    }


def test_supported_numbers_stay():
    raw = notes(team_a_strengths=["#12 had 9 of 14 kills.", "Hit .312 as a team.", "Set 1 ended 25\u201320."])
    checked = check_summary(raw, FACTS)
    assert checked["headline"] == "Team A won set 1 25-20."
    assert checked["team_a_strengths"] == raw["team_a_strengths"]


def test_unsupported_numbers_go():
    raw = notes(
        team_a_strengths=["#4 had 9 kills.", "Killed 31% of swings.", "Won by five.", "Had 15 kills."],
        match_notes="Team A led with 14 kills. They made 3 errors. Serving was steady.",
    )
    checked = check_summary(raw, FACTS)
    assert checked["team_a_strengths"] == []
    assert checked["match_notes"] == "Team A led with 14 kills. Serving was steady."


def test_a_bad_headline_is_replaced_or_the_notes_dropped():
    raw = notes(headline="A 99 point epic.", match_notes="Team A had 14 kills. More.")
    assert check_summary(raw, FACTS)["headline"] == "Team A had 14 kills."
    assert check_summary(notes(headline="A 99 point epic."), FACTS) is None
    assert check_summary({"headline": 5, "team_a_strengths": "x"}, FACTS) is None


def test_facts_count_what_was_tagged():
    match = build_match([play("aab")])
    facts = summary_facts(match, {"team_a": "A", "team_b": "B"})
    assert facts["sets"] == [{"set": 1, "team_a": 2, "team_b": 1}]
    assert facts["rallies_tagged"] == 3
    team = facts["teams"]["team_a"]
    assert (team["kills"], team["serves"], team["points_won_on_own_serve"]) == (2, 3, 2)
    assert facts["teams"]["team_b"]["points_won_on_opponent_serve"] == 1
    assert team["hitting_pct"] == 1.0
    assert facts["teams"]["team_b"]["hitting_pct"] == 1.0
