from app.models.screener import is_tasi_main_symbol
from app.services.shariah import is_fund_instrument, resolve_listed_company, search_listed_companies


def test_traded_funds_and_reits_stay_out_of_the_market() -> None:
    assert is_fund_instrument("4701")
    assert is_fund_instrument("4700")
    assert is_fund_instrument("4702")
    assert is_fund_instrument("4703")
    assert is_fund_instrument("4330")
    assert is_fund_instrument("4348", "الخبير ريت")
    assert is_fund_instrument("1120", "صندوق الراجحي")
    assert not is_fund_instrument("4240")
    assert not is_fund_instrument("2222")
    assert not is_fund_instrument("4021")
    assert not is_fund_instrument("6012")
    assert not is_tasi_main_symbol("4701")
    assert not is_tasi_main_symbol("4700")
    assert not is_tasi_main_symbol("4336")
    assert is_tasi_main_symbol("2222")
    assert is_tasi_main_symbol("6012")
    assert is_tasi_main_symbol("1831")
    assert is_tasi_main_symbol("4328")
    assert is_tasi_main_symbol("6022")


def test_fund_names_are_absent_from_search() -> None:
    assert search_listed_companies("صندوق الخبير") == []
    assert search_listed_companies("الرياض ريت") == []
    assert resolve_listed_company("4701") is None
    assert resolve_listed_company("4330") is None
    retail = resolve_listed_company("سينومي ريتيل")
    assert retail is not None and retail[0] == "4240"
    assert resolve_listed_company("لدن") == ("4328", "لدن")
    assert resolve_listed_company("أرماح") == ("6022", "أرماح")
