import threading
import time

import pytest

from worker.errors import WorkerError
from worker.pricing import Budget, BudgetExceeded, Rate, Tokens, estimate_video_tokens, rate_for

MODEL = "gemini-4-neon"


def test_list_prices():
    assert rate_for(MODEL) == Rate(input=3.0, cached_input=0.15, output=15.0)
    assert Tokens(input=1_000_000).cost(rate_for(MODEL)) == pytest.approx(3)
    assert Tokens(output=500_000, thinking=500_000).cost(rate_for(MODEL)) == pytest.approx(15)
    assert Tokens(input=1_000_000, cached=1_000_000).cost(rate_for(MODEL)) == pytest.approx(0.15)


def test_a_model_without_a_price_is_refused():
    with pytest.raises(WorkerError):
        Budget("some-new-model", 5)


def test_video_estimate_is_about_100_tokens_a_second():
    assert estimate_video_tokens(100, 1.0) == 10_201


def test_the_cap_holds_when_every_request_costs_its_worst_case():
    budget = Budget(MODEL, 2.0)
    with pytest.raises(BudgetExceeded):
        for _ in range(100):
            held = budget.reserve(50_000, 65_536)
            budget.settle(held, Tokens(input=50_000, output=held.max_output_tokens), "tag")
    assert 1.5 < budget.cost_usd <= 2.0


def test_the_output_limit_shrinks_to_what_is_left():
    budget = Budget(MODEL, 0.5)
    held = budget.reserve(10_000, 65_536)
    assert 4096 <= held.max_output_tokens < 65_536
    assert held.amount <= 0.5


def test_a_timed_out_request_keeps_its_reservation():
    budget = Budget(MODEL, 1.0)
    held = budget.reserve(1000, 40_000)
    budget.settle(held, None, "tag", maybe_billed=True)
    assert budget.cost_usd == 0
    assert budget.unconfirmed_usd == pytest.approx(held.amount)
    assert budget.reserve(1000, 65_536).max_output_tokens < 40_000


def test_a_refused_request_costs_nothing():
    budget = Budget(MODEL, 1.0)
    budget.settle(budget.reserve(1000, 40_000), None, "tag")
    assert budget.unconfirmed_usd == 0


def test_a_request_waits_for_running_ones():
    budget = Budget(MODEL, 1.2)
    first = budget.reserve(1000, 65_536)
    got = []
    thread = threading.Thread(target=lambda: got.append(budget.reserve(1000, 65_536)))
    thread.start()
    time.sleep(0.05)
    assert not got
    budget.settle(first, Tokens(input=1000, output=100), "tag")
    thread.join(timeout=2)
    assert got[0].max_output_tokens == 65_536


def test_usage_matches_the_contract_names():
    budget = Budget(MODEL, 5)
    budget.settle(budget.reserve(10, 10_000), Tokens(10, 0, 5, 2), "identify")
    usage = budget.usage()
    assert {
        k: usage[k] for k in ("model", "requests", "input_tokens", "output_tokens", "thinking_tokens")
    } == {
        "model": MODEL,
        "requests": 1,
        "input_tokens": 10,
        "output_tokens": 5,
        "thinking_tokens": 2,
    }
