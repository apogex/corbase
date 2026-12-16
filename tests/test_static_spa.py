"""Tests for FastAPI static frontend/dist serving, SPA fallback, and security headers."""

from __future__ import annotations

from pathlib import Path
import sys
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import _default_migrations_dir, get_settings
from app.db import _resolve_migrations_dir
from app.main import app, resolve_static_dir


def _create_fake_dist(root: Path) -> Path:
    dist = root / "dist"
    assets = dist / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    (dist / "index.html").write_text(
        "<!doctype html><html><body><div id='root'>Corbase SPA</div></body></html>",
        encoding="utf-8",
    )
    (dist / "icon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'></svg>", encoding="utf-8")
    (dist / "manifest.json").write_text('{"name":"Corbase"}', encoding="utf-8")
    (assets / "main-abc123.js").write_text("console.log('hm');", encoding="utf-8")
    (assets / "main-abc123.css").write_text("body { color: #fff; }", encoding="utf-8")
    return dist


def test_static_dist_assets_spa_fallback_and_traversal_protection(tmp_path: Path):
    dist = _create_fake_dist(tmp_path)
    cfg = get_settings()

    with (
        patch.object(cfg, "corbase_static_dir", dist),
        TestClient(app) as client,
    ):
        # Root & index.html served with no-cache
        r_root = client.get("/")
        assert r_root.status_code == 200
        assert "Corbase SPA" in r_root.text
        assert "no-cache" in r_root.headers.get("cache-control", "")

        r_head = client.head("/")
        assert r_head.status_code == 200

        # Hashed /assets/* served with immutable long cache
        r_js = client.get("/assets/main-abc123.js")
        assert r_js.status_code == 200
        assert "console.log('hm')" in r_js.text
        assert "immutable" in r_js.headers.get("cache-control", "")
        assert "javascript" in r_js.headers.get("content-type", "")

        r_css = client.get("/assets/main-abc123.css")
        assert r_css.status_code == 200
        assert "text/css" in r_css.headers.get("content-type", "")

        # Top-level static files
        r_icon = client.get("/icon.svg")
        assert r_icon.status_code == 200
        assert "image/svg+xml" in r_icon.headers.get("content-type", "")

        r_manifest = client.get("/manifest.json")
        assert r_manifest.status_code == 200
        assert "application/json" in r_manifest.headers.get("content-type", "")

        # Missing /assets/* MUST return 404 (not index.html)
        r_missing_asset = client.get("/assets/nonexistent-999.js")
        assert r_missing_asset.status_code == 404

        # Client-side SPA routes fall back to index.html
        for spa_route in ("/sync", "/journal", "/plan", "/settings", "/metric/hrv"):
            r_spa = client.get(spa_route)
            assert r_spa.status_code == 200
            assert "Corbase SPA" in r_spa.text
            assert "no-cache" in r_spa.headers.get("cache-control", "")

        # Missing /api/* routes MUST return 404 JSON (never index.html)
        r_api_404 = client.get("/api/nonexistent-endpoint")
        assert r_api_404.status_code == 404
        assert r_api_404.json()["detail"] == "Not Found"

        # Path traversal & dotfile protection (raw encoded .. plus dotfiles)
        for bad_path in (
            "/%2e%2e/%2e%2e/etc/passwd",
            "/assets/%2e%2e/.env",
            "/.env",
            "/.git/HEAD",
        ):
            r_bad = client.get(bad_path)
            assert r_bad.status_code == 404


def test_security_headers_and_tauri_x_frame_compatibility(tmp_path: Path):
    dist = _create_fake_dist(tmp_path)
    cfg = get_settings()

    with (
        patch.object(cfg, "corbase_static_dir", dist),
        patch.object(cfg, "corbase_token", ""),
        TestClient(app) as client,
    ):
        for path in ("/", "/assets/main-abc123.js", "/api/health"):
            res = client.get(path)
            assert res.status_code == 200
            hdrs = {k.lower(): v for k, v in res.headers.items()}
            assert hdrs.get("x-content-type-options") == "nosniff"
            assert hdrs.get("referrer-policy") == "no-referrer"
            assert hdrs.get("permissions-policy") == "camera=(), microphone=(), geolocation=()"
            # Never DENY; SAMEORIGIN in standalone browser mode
            assert hdrs.get("x-frame-options") == "SAMEORIGIN"

    # When CORBASE_TOKEN is set (Tauri sidecar mode), X-Frame-Options is omitted
    # and static assets stay reachable without requiring X-Corbase-Token.
    with (
        patch.object(cfg, "corbase_static_dir", dist),
        patch.object(cfg, "corbase_token", "super-secret-launch-token"),
        TestClient(app) as client,
    ):
        r_spa = client.get("/")
        assert r_spa.status_code == 200
        hdrs = {k.lower(): v for k, v in r_spa.headers.items()}
        assert hdrs.get("x-content-type-options") == "nosniff"
        assert "x-frame-options" not in hdrs

        assert client.get("/api/health").status_code == 401
        assert client.get("/api/health", headers={"X-Corbase-Token": "wrong"}).status_code == 401
        r_ok = client.get("/api/health", headers={"X-Corbase-Token": "super-secret-launch-token"})
        assert r_ok.status_code == 200
        # Legacy X-HM-Token fallback header continues to work
        r_legacy = client.get("/api/health", headers={"X-HM-Token": "super-secret-launch-token"})
        assert r_legacy.status_code == 200
        assert "x-frame-options" not in {k.lower(): v for k, v in r_ok.headers.items()}


def test_meipass_resolution_for_static_and_migrations(tmp_path: Path, monkeypatch):
    bundle_root = tmp_path / "meipass_bundle"
    dist = _create_fake_dist(bundle_root / "frontend")
    mig = bundle_root / "db" / "duckdb_migrations"
    mig.mkdir(parents=True, exist_ok=True)
    (mig / "001_init_schema.sql").write_text("SELECT 1;", encoding="utf-8")

    cfg = get_settings()
    monkeypatch.setattr(sys, "_MEIPASS", str(bundle_root), raising=False)
    with (
        patch.object(cfg, "corbase_static_dir", None),
        patch.object(cfg, "migrations_dir", tmp_path / "nonexistent_migrations"),
    ):
        assert resolve_static_dir() == dist
        assert _default_migrations_dir() == mig
        assert _resolve_migrations_dir() == mig
