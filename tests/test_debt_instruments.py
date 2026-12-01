from app.models.screener import is_tasi_main_symbol
from app.services.shariah import is_debt_instrument


def test_sukuk_symbols_are_excluded_and_known_equities_stay() -> None:
    assert is_debt_instrument("5274")
    assert is_debt_instrument("5333")
    assert is_debt_instrument("1120", name="صكوك الراجحي")
    assert not is_debt_instrument("5110")
    assert not is_debt_instrument("1120")
    assert not is_tasi_main_symbol("5274")
    assert not is_tasi_main_symbol("5333")
    assert is_tasi_main_symbol("5110")
    assert is_tasi_main_symbol("1120")
