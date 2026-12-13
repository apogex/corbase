"""End-to-end FastAPI endpoint tests across all 6 timeframes (1D..1Y)."""

from fastapi.testclient import TestClient

from app.main import app


def test_health_and_categories_and_summary():
    with TestClient(app) as client:
        r = client.get("/api/health")
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok"
        assert body["sample_rows"] > 0

        cats = client.get("/api/categories")
        assert cats.status_code == 200
        cat_names = [c["name"] for c in cats.json()["categories"]]
        assert "Training & Readiness" in cat_names
        assert "Heart" in cat_names
        assert "Sleep" in cat_names

        summary = client.get("/api/summary")
        assert summary.status_code == 200
        s_body = summary.json()
        assert s_body["has_data"] is True
        assert s_body["readiness"]["status"] in ("GO", "CAUTION", "NO-GO")


def test_metric_series_all_timeframes():
    with TestClient(app) as client:
        for short_key in (
            "hrv",
            "heart-rate",
            "sleep",
            "steps",
            "recovery-score",
            "workload-ratio-acwr",
        ):
            for rng in ("1D", "1W", "1M", "3M", "6M", "1Y", "ALL"):
                resp = client.get(f"/api/metrics/{short_key}/series?range={rng}")
                assert resp.status_code == 200, f"Failed for {short_key} {rng}: {resp.text}"
                payload = resp.json()
                assert payload["range"] == rng
                assert "max_end_date" in payload
                assert "series" in payload
                assert "stats" in payload


def test_metric_series_future_end_clamped_and_all_range():
    with TestClient(app) as client:
        resp_future = client.get("/api/metrics/hrv/series?range=1W&end=2099-01-01")
        assert resp_future.status_code == 200
        fut = resp_future.json()
        assert fut["end_date"] == fut["max_end_date"]
        assert fut["end_date"] < "2099-01-01"

        resp_all = client.get("/api/metrics/hrv/series?range=ALL")
        assert resp_all.status_code == 200
        all_data = resp_all.json()
        assert all_data["stats"]["count"] > 365
        assert all_data["stats"]["delta_pct"] is None
        assert all_data["start_date"] < "2025-01-01"


def test_workouts_and_ingest_status():
    with TestClient(app) as client:
        w = client.get("/api/workouts?range=1M")
        assert w.status_code == 200
        assert "workouts" in w.json()

        st = client.get("/api/ingest/status")
        assert st.status_code == 200
        assert "recent_logs" in st.json()


def test_summary_current_week_trimp_budget():
    with TestClient(app) as client:
        # 2026-12-02 is Wednesday -> Mon=2026-11-30 .. Sun=2026-12-06
        resp = client.get("/api/summary?as_of=2026-12-02")
        assert resp.status_code == 200
        forecast = resp.json()["forecast"]

        assert forecast["week_start"] == "2026-11-30"
        assert forecast["week_end"] == "2026-12-06"
        assert forecast["days_remaining"] == 4
        assert forecast["completed_trimp"] >= 0
        assert forecast["remaining_recommended"] >= 0
        assert forecast["safe_budget_min"] <= forecast["recommended_budget"] <= forecast["safe_budget_max"]

        bars = forecast["trimp_7d"]
        assert len(bars) == 7
        assert [b["weekday"] for b in bars] == [0, 1, 2, 3, 4, 5, 6]
        assert bars[0]["day"] == "2026-11-30"
        assert bars[0]["is_future"] is False
        assert bars[2]["day"] == "2026-12-02"
        assert bars[2]["is_today"] is True
        assert bars[3]["is_future"] is True
        assert bars[6]["day"] == "2026-12-06"


def test_unified_blood_pressure_and_vitals_thresholds():
    with TestClient(app) as client:
        cats_en = client.get("/api/categories?lang=en").json()["categories"]
        heart_en = next(c for c in cats_en if c["key"] == "Heart")
        short_keys_en = {m["short_key"]: m for m in heart_en["metrics"]}
        assert "blood-pressure" in short_keys_en
        assert "blood-pressure-systolic" not in short_keys_en
        assert "blood-pressure-diastolic" not in short_keys_en
        assert short_keys_en["blood-pressure"]["has_data"] is True
        assert short_keys_en["blood-pressure"]["latest_display"] is not None
        assert "/" in short_keys_en["blood-pressure"]["latest_display"]

        cats_ru = client.get("/api/categories?lang=ru").json()["categories"]
        heart_ru = next(c for c in cats_ru if c["key"] == "Heart")
        bp_ru = next(m for m in heart_ru["metrics"] if m["short_key"] == "blood-pressure")
        assert bp_ru["display_name"] == "Артериальное давление (BP)"

        bp_1w = client.get("/api/metrics/blood-pressure/series?range=1W")
        assert bp_1w.status_code == 200
        d1w = bp_1w.json()
        assert d1w["chart_type"] == "blood_pressure"
        assert d1w["thresholds"] == {"sys_normal": 120, "dia_normal": 80}
        assert len(d1w["series"]) > 0
        assert d1w["summary"]["latest_sys"] is not None
        assert d1w["summary"]["latest_dia"] is not None
        assert d1w["summary"]["pulse_pressure_avg"] > 0

        bp_all = client.get("/api/metrics/blood-pressure/series?range=ALL")
        assert bp_all.status_code == 200
        assert len(bp_all.json()["series"]) >= len(d1w["series"])

        vo = client.get("/api/metrics/vitals-overview/series?range=1M")
        assert vo.status_code == 200
        th = vo.json()["thresholds"]
        assert th["baseline"] == 0.0
        assert th["normal_low"] == -0.3
        assert th["normal_high"] == 0.3
        assert th["temp_caution"] == 0.35
        assert th["temp_spike"] >= 0.35
