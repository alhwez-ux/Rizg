from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import watchlist as watchlist_router
from app.services.followed import FollowedCompanies


def test_followed_list_roundtrips_across_a_new_store(tmp_path) -> None:
    path = tmp_path / "followed.json"
    book = FollowedCompanies(path)
    assert book.snapshot() == {"saved": False, "companies": [], "removed": []}

    saved = book.replace(
        [
            {"symbol": "1120", "name": "الراجحي"},
            {"symbol": "1120", "name": "مكرر"},
            {"symbol": "22", "name": "ناقص"},
            {"symbol": "2222", "name": "أرامكو"},
        ]
    )
    assert saved["saved"] is True
    assert [item["symbol"] for item in saved["companies"]] == ["1120", "2222"]

    again = FollowedCompanies(path)
    assert again.snapshot()["companies"][0]["name"] == "الراجحي"
    assert again.snapshot()["saved"] is True


def test_a_long_user_list_is_not_truncated(tmp_path) -> None:
    from app.services.shariah import is_debt_instrument, is_prohibited, is_unlisted_symbol

    path = tmp_path / "followed.json"
    book = FollowedCompanies(path)
    companies = []
    index = 1000
    while len(companies) < 60:
        symbol = f"{index:04d}"
        index += 1
        if is_unlisted_symbol(symbol) or is_prohibited(symbol) or is_debt_instrument(symbol):
            continue
        companies.append({"symbol": symbol, "name": f"شركة {symbol}"})
    saved = book.replace(companies)
    assert len(saved["companies"]) == 60
    assert [item["symbol"] for item in saved["companies"]] == [item["symbol"] for item in companies]
    assert [item["symbol"] for item in FollowedCompanies(path).snapshot()["companies"]] == [
        item["symbol"] for item in companies
    ]


def test_a_short_save_keeps_names_the_payload_omitted(tmp_path) -> None:
    path = tmp_path / "followed.json"
    book = FollowedCompanies(path)
    book.replace([{"symbol": "2010", "name": "سابك"}, {"symbol": "1120", "name": "الراجحي"}])
    kept = book.replace([{"symbol": "2010", "name": "سابك"}])
    assert [item["symbol"] for item in kept["companies"]] == ["2010", "1120"]
    assert kept["removed"] == []


def test_the_delete_list_stays_gone_when_a_stale_save_sends_it_back(tmp_path) -> None:
    path = tmp_path / "followed.json"
    book = FollowedCompanies(path)
    book.replace([{"symbol": "2010", "name": "سابك"}, {"symbol": "1120", "name": "الراجحي"}])
    deleted = book.replace([{"symbol": "2010", "name": "سابك"}], removed=["1120"])
    assert [item["symbol"] for item in deleted["companies"]] == ["2010"]
    assert deleted["removed"] == ["1120"]
    stale = book.replace([{"symbol": "2010", "name": "سابك"}, {"symbol": "1120", "name": "الراجحي"}])
    assert [item["symbol"] for item in stale["companies"]] == ["2010"]
    assert stale["removed"] == ["1120"]
    restored = book.replace([{"symbol": "1120", "name": "الراجحي"}], added=["1120"])
    assert [item["symbol"] for item in restored["companies"]] == ["1120", "2010"]
    assert restored["removed"] == []


def test_clearing_the_follow_list_stays_empty(tmp_path) -> None:
    path = tmp_path / "followed.json"
    book = FollowedCompanies(path)
    book.replace([{"symbol": "2010", "name": "سابك"}])
    cleared = book.replace([], cleared=True)
    assert cleared == {"saved": True, "companies": [], "removed": ["2010"]}
    assert FollowedCompanies(path).snapshot()["companies"] == []


def test_followed_route_is_shared_by_a_new_client(tmp_path) -> None:
    app = FastAPI()
    app.include_router(watchlist_router.router)
    app.state.followed = FollowedCompanies(tmp_path / "followed.json")
    client = TestClient(app)

    missing = client.get("/api/v1/watchlist/followed")
    assert missing.status_code == 200
    assert missing.json() == {"saved": False, "companies": [], "removed": []}

    saved = client.put(
        "/api/v1/watchlist/followed",
        json={"companies": [{"symbol": "1120", "name": "الراجحي"}, {"symbol": "7010", "name": "اس تي سي"}]},
    )
    assert saved.status_code == 200
    assert [item["symbol"] for item in saved.json()["companies"]] == ["1120", "7010"]

    again = client.get("/api/v1/watchlist/followed")
    assert again.json()["saved"] is True
    assert again.json()["companies"][1]["name"] == "اس تي سي"

    shortened = client.put("/api/v1/watchlist/followed", json={"companies": [{"symbol": "1120", "name": "الراجحي"}]})
    assert [item["symbol"] for item in shortened.json()["companies"]] == ["1120", "7010"]

    deleted = client.put(
        "/api/v1/watchlist/followed",
        json={"companies": [{"symbol": "1120", "name": "الراجحي"}], "removed": ["7010"]},
    )
    assert [item["symbol"] for item in deleted.json()["companies"]] == ["1120"]
    assert deleted.json()["removed"] == ["7010"]
