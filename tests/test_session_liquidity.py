from app.services.session_liquidity import display_session_liquidity


def test_an_open_session_uses_the_fuller_book_instead_of_the_partial_tape() -> None:
    total = display_session_liquidity(
        book_value=2_400_000_000,
        book_day="2026-12-16",
        tape_value=18_000_000,
        published=18_000_000,
        today="2026-12-16",
        in_session=True,
    )
    assert total == 2_400_000_000


def test_a_previous_session_book_does_not_replace_today_tape() -> None:
    total = display_session_liquidity(
        book_value=8_000_000_000,
        book_day="2026-12-15",
        tape_value=18_000_000,
        published=18_000_000,
        today="2026-12-16",
        in_session=True,
    )
    assert total == 18_000_000


def test_a_loaded_book_still_counts_when_the_tape_print_is_empty() -> None:
    total = display_session_liquidity(
        book_value=640_000_000,
        book_day="2026-12-16",
        tape_value=0,
        published=0,
        today="2026-12-16",
        in_session=True,
    )
    assert total == 640_000_000


def test_price_times_volume_fills_a_partial_tape_on_the_same_session() -> None:
    total = display_session_liquidity(
        book_value=18_000_000,
        book_day="2026-12-17",
        tape_value=18_000_000,
        published=18_000_000,
        today="2026-12-17",
        in_session=True,
        share_turnover=2_400_000_000,
    )
    assert total == 2_400_000_000


def test_after_the_close_the_same_session_keeps_the_fuller_turnover() -> None:
    total = display_session_liquidity(
        book_value=18_000_000,
        book_day="2026-12-17",
        tape_value=None,
        published=18_000_000,
        today="2026-12-17",
        in_session=False,
        share_turnover=4_100_000_000,
    )
    assert total == 4_100_000_000


def test_after_the_close_the_published_session_print_is_kept() -> None:
    total = display_session_liquidity(
        book_value=5_000_000_000,
        book_day="2026-12-16",
        tape_value=None,
        published=5_000_000_000,
        today="2026-12-17",
        in_session=False,
    )
    assert total == 5_000_000_000
