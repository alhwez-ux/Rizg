from datetime import datetime

from app.services.close_alert_gate import (
    INTRADAY_PRECLOSE_TITLE,
    gate_alert_notices,
    session_alert_title,
)
from app.services.tasi_clock import TASI_TZ


OPEN = datetime(2026, 12, 20, 14, 41, tzinfo=TASI_TZ)
AUCTION = datetime(2026, 12, 20, 15, 5, tzinfo=TASI_TZ)
CLOSED = datetime(2026, 12, 20, 15, 40, tzinfo=TASI_TZ)


def test_open_session_relabels_close_recommendation_titles() -> None:
    assert session_alert_title("توصية إغلاق — اختراق 🚀", OPEN) == INTRADAY_PRECLOSE_TITLE
    assert session_alert_title("توصية إغلاق — اختراق بعد اختبار 📈", OPEN) == INTRADAY_PRECLOSE_TITLE
    assert session_alert_title("توصية إغلاق — اختراق 🚀", AUCTION) == "توصية إغلاق — اختراق 🚀"
    assert session_alert_title("توصية إغلاق — اختراق 🚀", CLOSED) == "توصية إغلاق — اختراق 🚀"
    assert session_alert_title("انطلاقة لحظية", OPEN) == "انطلاقة لحظية"


def test_open_session_never_dispatches_close_recommendation_label() -> None:
    rows = [
        {
            "id": "reco-6016-bounce",
            "title": "توصية إغلاق — اختراق بعد اختبار 📈",
            "symbol": "6016",
            "name": "برغرايززر",
        },
        {"id": "surge-2222", "title": "انطلاقة لحظية", "symbol": "2222", "name": "أرامكو السعودية"},
    ]
    live = gate_alert_notices(rows, quotes_fresh=True, moment=OPEN)
    titles = [item["title"] for item in live]
    assert INTRADAY_PRECLOSE_TITLE in titles
    assert all("توصية إغلاق" not in title for title in titles)
    stale = gate_alert_notices(rows, quotes_fresh=False, moment=OPEN)
    stale_titles = [item["title"] for item in stale]
    assert INTRADAY_PRECLOSE_TITLE not in stale_titles
    assert all("توصية إغلاق" not in title for title in stale_titles)
    assert "انطلاقة لحظية" in stale_titles


def test_after_close_keeps_close_recommendation_label() -> None:
    rows = [{"id": "reco-6016-bounce", "title": "توصية إغلاق — اختراق بعد اختبار 📈", "symbol": "6016"}]
    kept = gate_alert_notices(rows, quotes_fresh=True, moment=CLOSED)
    assert kept[0]["title"] == "توصية إغلاق — اختراق بعد اختبار 📈"
