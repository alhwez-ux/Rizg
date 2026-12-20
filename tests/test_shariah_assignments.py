import json

from app.services.shariah import (
    classified_status,
    remember_shariah_assignment,
    reset_shariah_assignments,
    shariah_assignments,
)


def test_assignment_fills_only_an_unclassified_listed_name(tmp_path, monkeypatch) -> None:
    path = tmp_path / "shariah_assignments.json"
    monkeypatch.setattr("app.services.shariah._ASSIGNMENTS_PATH", path)
    reset_shariah_assignments()

    assert remember_shariah_assignment("1120", "MIXED") is None
    assert remember_shariah_assignment("4701", "PURE") is None
    assert classified_status("1120") == "MIXED"

    saved = remember_shariah_assignment("4328", "نقي", "لدن")
    assert saved == {"symbol": "4328", "status": "PURE"}
    assert classified_status("4328") == "PURE"
    stored = json.loads(path.read_text(encoding="utf-8"))
    assert stored == [{"symbol": "4328", "status": "PURE"}]
    assert shariah_assignments()["4328"] == "PURE"

    reset_shariah_assignments()
