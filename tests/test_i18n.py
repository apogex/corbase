"""Tests for Russian (lang=ru) localization across API endpoints."""

from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.catalog.i18n_ru import localize_metric, localize_readiness_reason
from app.routers.categories import _humanize_category_value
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


def test_ru_gender_agreement(tmp_path: Path):
    m_male = localize_metric({"short_key": "recovery-score", "display_name": "Recovery Score", "methodology": ""}, "ru", gender="male")
    m_female = localize_metric({"short_key": "recovery-score", "display_name": "Recovery Score", "methodology": ""}, "ru", gender="female")
    assert "≥45% - ГОТОВ;" in m_male["methodology"]
    assert "≥45% - ГОТОВА;" in m_female["methodology"]

    r_male = localize_readiness_reason("Recovery Score 70% on 3/4 days", "ru", gender="male")
    r_female = localize_readiness_reason("Готов к тренировке on 3/4 days", "ru", gender="female")
    assert "за 3/4 дней" in r_male
    assert "Готова к тренировке за 3/4 дней" == r_female

    male_cfg = tmp_path / "athlete_male.yaml"
    male_cfg.write_text("personal:\n  age: 30\n  gender: male\n", encoding="utf-8")
    female_cfg = tmp_path / "athlete_female.yaml"
    female_cfg.write_text("personal:\n  age: 30\n  gender: female\n", encoding="utf-8")

    with TestClient(app) as client:
        with patch("app.routers.summary.get_athlete_config_path", return_value=male_cfg):
            s_male = client.get("/api/summary?lang=ru")
            assert s_male.status_code == 200
            assert s_male.json()["gender"] == "male"
        with patch("app.routers.summary.get_athlete_config_path", return_value=female_cfg):
            s_female = client.get("/api/summary?lang=ru")
            assert s_female.status_code == 200
            assert s_female.json()["gender"] == "female"


def test_category_values_ru_localization():
    assert _humanize_category_value("HKCategoryValueMenstrualFlowLight", "ru") == "Лёгкие"
    assert _humanize_category_value("HKCategoryValueMenstrualFlowMedium", "ru") == "Умеренные"
    assert _humanize_category_value("HKCategoryValueMenstrualFlowHeavy", "ru") == "Обильные"
    assert _humanize_category_value("HKCategoryValueOvulationTestResultLuteinizingHormoneSurge", "ru") == "Пик ЛГ"
    assert _humanize_category_value("HKCategoryValueContraceptiveOral", "ru") == "Перорально"
    assert _humanize_category_value("HKCategoryValueEnvironmentalAudioExposureEventMomentaryLimit", "ru") == "Кратковременное превышение"
    assert _humanize_category_value("HKCategoryValueHeadphoneAudioExposureEventSevenDayLimit", "ru") == "Превышение за 7 дней"
    assert _humanize_category_value("HKCategoryValueMenstrualFlowMedium", "en") == "Medium"


def test_dynamic_healthkit_metrics_and_fallback_desc_ru_localization():
    for sk, expected_fragment in (
        ("high-heart-rate-event", "Высокий пульс в покое"),
        ("low-heart-rate-event", "Низкий пульс в покое"),
        ("irregular-heart-rhythm-event", "Нерегулярный ритм"),
        ("sleep-duration-goal", "Цель длительности сна"),
    ):
        loc = localize_metric(
            {
                "short_key": sk,
                "display_name": sk,
                "category": "Heart",
                "description": f"Apple HealthKit metric ({sk}) imported from health records.",
            },
            "ru",
        )
        assert expected_fragment in loc["display_name"]
        assert "Apple HealthKit metric" not in loc["description"]

    future = localize_metric(
        {
            "short_key": "future-unknown-metric",
            "display_name": "Future Unknown Metric",
            "category": "Other Data",
            "description": "Apple HealthKit metric (HKCategoryTypeIdentifierFutureThing) imported from health records.",
        },
        "ru",
    )
    assert future["description"] == (
        "Показатель Apple HealthKit (HKCategoryTypeIdentifierFutureThing), импортированный из истории здоровья."
    )


def test_sleep_stage_terminology_ru_unified():
    import re
    from app.ai.prompt import _build_system_prompt

    latin_re = re.compile(r"\b(Deep|Core|REM|Awake)\b")

    loc = localize_metric(
        {
            "short_key": "sleep-score",
            "display_name": "Sleep Score",
            "category": "Training & Readiness",
            "description": "Sleep architecture score.",
            "methodology": "Formula.",
        },
        "ru",
    )
    assert "глубокому" in loc["description"] and "быстрому" in loc["description"]
    assert "глубокий" in loc["methodology"] and "быстрый" in loc["methodology"]
    assert not latin_re.search(loc["description"])
    assert not latin_re.search(loc["methodology"])

    with TestClient(app) as client:
        resp_cats = client.get("/api/categories?lang=ru")
        assert resp_cats.status_code == 200
        by_key = {c["key"]: {m["short_key"]: m for m in c["metrics"]} for c in resp_cats.json()["categories"]}
        assert "sleep-score" in by_key["Training & Readiness"]

        resp_detail = client.get("/api/metrics/sleep-score?lang=ru")
        assert resp_detail.status_code == 200
        sleep_score = resp_detail.json()["metric"]

        resp_sleep = client.get("/api/metrics/sleep?lang=ru")
        assert resp_sleep.status_code == 200
        sleep_metric = resp_sleep.json()["metric"]

    assert "глубокому" in sleep_score["description"] and "быстрому" in sleep_score["description"]
    assert not latin_re.search(sleep_score["description"])
    assert "глубокий" in sleep_score["methodology"] and "быстрый" in sleep_score["methodology"]
    assert not latin_re.search(sleep_score["methodology"])

    for term in ("глубокий сон", "базовый сон", "быстрый сон", "бодрствование"):
        assert term in sleep_metric["description"]
    assert not latin_re.search(sleep_metric["description"])

    prompt_ru = _build_system_prompt("ru")
    assert "глубокий сон, базовый сон, быстрый сон, бодрствование" in prompt_ru
    assert "Deep, Core, REM" not in prompt_ru
