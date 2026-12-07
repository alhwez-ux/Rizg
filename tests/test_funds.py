from app.models.screener import is_tasi_main_symbol
from app.services.shariah import resolve_listed_company, search_listed_companies


def test_unlisted_tickers_are_absent_from_the_company_catalog() -> None:
    assert resolve_listed_company("1090") is None
    assert resolve_listed_company("4201") is None
    assert resolve_listed_company("9510") is None
    assert resolve_listed_company("4701") is None
    mills = [item[0] for item in search_listed_companies("المطاحن العربية")]
    assert mills == ["2285"]
    assert all(symbol not in {"1090", "4201", "9510", "4701"} for symbol, _name in search_listed_companies("الفرنسي"))


def test_listed_companies_and_screen_outputs_stay() -> None:
    assert resolve_listed_company("لدن") == ("4328", "لدن")
    assert resolve_listed_company("أرماح") == ("6022", "أرماح")
    assert resolve_listed_company("4021") == ("4021", "المركز الكندي الطبي")
    assert resolve_listed_company("4330") is not None
    assert is_tasi_main_symbol("4330") is True
    assert is_tasi_main_symbol("2222") is True
    assert is_tasi_main_symbol("6012") is True
    assert is_tasi_main_symbol("4701") is False
