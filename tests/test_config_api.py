"""Tests for athlete config inspection, auto-seeding, validation, and atomic persistence."""

from __future__ import annotations

import os
import stat
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app


def test_get_and_update_athlete_config(tmp_path):
    cfg = get_settings()
    athlete_file = tmp_path / "athlete.yaml"

    with (
        patch.object(cfg, "athlete_config_path", athlete_file),
        TestClient(app) as client,
    ):
        # First read auto-seeds generic athlete.yaml when missing
        r = client.get("/api/config/athlete")
        assert r.status_code == 200
        assert athlete_file.exists()
        assert stat.S_IMODE(os.stat(athlete_file).st_mode) == 0o600

        data = r.json()["config"]
        assert data["personal"]["age"] == 35
        assert data["personal"]["max_hr"] == 185

        # Invalid weights sum must be rejected with 422
        bad = {**data, "recovery_weights": {"hrv": 0.5, "sleep": 0.5, "rhr": 0.5, "stress": 0.5}}
        r_bad = client.put("/api/config/athlete", json={"config": bad, "recompute": False})
        assert r_bad.status_code == 422

        # Valid update persists atomically with 0600 mode
        updated = {**data, "personal": {**data["personal"], "max_hr": 188}}
        r_ok = client.put("/api/config/athlete", json={"config": updated, "recompute": False})
        assert r_ok.status_code == 200
        assert r_ok.json()["saved"] is True
        assert stat.S_IMODE(os.stat(athlete_file).st_mode) == 0o600

        r_again = client.get("/api/config/athlete")
        assert r_again.status_code == 200
        assert r_again.json()["config"]["personal"]["max_hr"] == 188
