from app.services.session_turnover import turnover_from_summary


def test_the_summary_value_is_the_session_turnover() -> None:
    assert turnover_from_summary({"value": 4_118_531_206.77, "total_volume": 203_560_856}) == 4_118_531_206.77


def test_share_volume_is_not_the_turnover() -> None:
    assert turnover_from_summary({"total_volume": 203_560_856}) is None


def test_a_blank_or_broken_summary_is_ignored() -> None:
    assert turnover_from_summary({"value": 0}) is None
    assert turnover_from_summary({"value": "nope"}) is None
    assert turnover_from_summary(None) is None
    assert turnover_from_summary([]) is None
