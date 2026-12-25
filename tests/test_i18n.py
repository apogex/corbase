"""Tests for Russian (lang=ru) localization across API endpoints."""

from fastapi.testclient import TestClient

from app.main import app


def test_categories_ru_localization():
    with TestClient(app) as client:
        resp = client.get("/api/categories?lang=ru")
        assert resp.status_code == 200
        cats = resp.json()["categories"]

    by_key = {c["key"]: c for c in cats}
    assert "Training & Readiness" in by_key
    assert by_key["Training & Readiness"]["name"] == "Тренировки и готовность"
    assert "Heart" in by_key
    assert by_key["Heart"]["name"] == "Сердце"

    training_metrics = {m["short_key"]: m for m in by_key["Training & Readiness"]["metrics"]}
    assert training_metrics["recovery-score"]["display_name"] == "Оценка восстановления"

    heart_metrics = {m["short_key"]: m for m in by_key["Heart"]["metrics"]}
    assert heart_metrics["heart-rate"]["display_name"] == "Пульс (HR)"
    assert heart_metrics["hrv"]["display_name"] == "Вариабельность сердечного ритма (HRV SDNN)"

    # Metrics with acronym-based English keys keep them in parentheses; plain-word duplicates are exempt (UI-27).
    no_english_paren_keys = {"recovery-score"}
    for c in cats:
        for m in c["metrics"]:
            if m["short_key"] in no_english_paren_keys:
                assert m["display_name"].strip() != ""
                assert "Recovery" not in m["display_name"]
                continue
            assert "(" in m["display_name"] and ")" in m["display_name"], (
                f"Metric {m['short_key']} missing English abbreviation in RU title: {m['display_name']}"
            )


def test_metric_series_ru_localization():
    with TestClient(app) as client:
        resp = client.get("/api/metrics/hrv/series?range=1M&lang=ru")
        assert resp.status_code == 200
        data = resp.json()

    metric = data["metric"]
    assert metric["display_name"] == "Вариабельность сердечного ритма (HRV SDNN)"
    assert metric["category"] == "Сердце"
    assert metric["description"] != ""


def test_summary_and_workouts_ru_localization():
    with TestClient(app) as client:
        s_resp = client.get("/api/summary?lang=ru")
        assert s_resp.status_code == 200
        summary = s_resp.json()
        assert summary["has_data"] is True
        assert summary["readiness"]["reasons"]
        assert summary["kpis"]["load"]["acwr_risk"]

        w_resp = client.get("/api/workouts?range=1M&lang=ru")
        assert w_resp.status_code == 200
        workouts = w_resp.json()
        assert "activity_types" in workouts
        assert "workouts" in workouts
        if workouts["workouts"]:
            assert workouts["workouts"][0]["display_type"]
