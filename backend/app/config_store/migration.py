"""Idempotent v1 -> v2 config architecture migration with archive safety."""

from __future__ import annotations

import json
import logging
import shutil
from datetime import date, datetime
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.config_store.device import (
    DEFAULT_SYNC_CONFIGS_SUBFOLDER,
    default_device_config,
    get_local_config_dir,
)
from app.config_store.preferences import (
    DASHBOARD_SCHEMA_VERSION,
    VALID_UI_LANGS,
    VALID_UI_THEMES,
    _default_ai_section,
    _default_dashboard_section,
    _sanitize_dashboards,
    _sanitize_profile_preset,
    _sanitize_summary_layout,
    normalize_ui_units,
)
from app.config_store.registry import (
    CONFIG_VERSION,
    LEGACY_V1_ARCHIVE_DIR,
    LEGACY_V1_CONFIG_FILES,
)
from app.config_store.storage import get_active_config_dir
from app.fs_atomic import atomic_write_json

logger = logging.getLogger(__name__)


def _json_safe(obj: Any) -> Any:
    if isinstance(obj, (datetime, date)):
        return obj.isoformat()
    if isinstance(obj, dict):
        return {str(k): _json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_json_safe(v) for v in obj]
    return obj


def _read_json_dict(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception as exc:
        logger.warning("Migration could not parse %s: %s", path, exc)
        return {}


def _read_yaml_dict(path: Path) -> Optional[dict[str, Any]]:
    if not path.is_file():
        return None
    try:
        import yaml

        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return _json_safe(data)
    except Exception as exc:
        logger.warning("Migration could not parse YAML %s: %s", path, exc)
    return None


def _verify_v2_json(path: Path) -> bool:
    if not path.is_file():
        return False
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return isinstance(data, dict) and data.get("version") == CONFIG_VERSION
    except Exception as exc:
        logger.warning("Migration failed to verify %s: %s", path, exc)
        return False


def _archive_file(src: Path, archive_dir: Path) -> None:
    if not src.is_file():
        return
    archive_dir.mkdir(parents=True, exist_ok=True)
    dst = archive_dir / src.name
    if dst.exists():
        stem, suffix = src.stem, src.suffix
        for idx in range(1, 100):
            cand = archive_dir / f"{stem}.{idx}{suffix}"
            if not cand.exists():
                dst = cand
                break
    try:
        src.rename(dst)
    except OSError:
        # Cross-device move (e.g., iCloud Drive -> local App Support)
        shutil.copy2(src, dst)
        src.unlink(missing_ok=True)


def migrate_configs_v1_to_v2(
    *,
    local_config_dir: Optional[Path] = None,
    overwrite_v2: bool = False,
) -> dict[str, Any]:
    """Migrate legacy v1 config files to v2 JSON layout idempotently.

    Order:
      1. device.json (from storage.json + sync.json + dashboard.onboarding_completed)
      2. secrets.json (from ai.json.api_key, mode 0o600)
      3. preferences.json (from ui.json + dashboard.json + ai.json non-secret prefs)
      4. athlete.json (from athlete.yaml)
      5. Validate written files and archive migrated v1 files to .legacy-v1-archive/
    """
    local_dir = Path(local_config_dir) if local_config_dir is not None else get_local_config_dir()
    archive_dir = local_dir / LEGACY_V1_ARCHIVE_DIR

    # Check if any legacy file exists in local_dir first
    local_legacy = {name: local_dir / name for name in LEGACY_V1_CONFIG_FILES if (local_dir / name).is_file()}

    # Also check currently resolved active_config_dir for synced legacy athlete.yaml / athlete.example.yaml
    active_dir_before = get_active_config_dir() if local_config_dir is None else local_dir
    active_athlete_yaml = active_dir_before / "athlete.yaml"
    active_example_yaml = active_dir_before / "athlete.example.yaml"
    if not local_legacy and not active_athlete_yaml.is_file() and not active_example_yaml.is_file():
        return {"migrated": False, "written": [], "archived": []}

    written: list[str] = []
    skipped: list[str] = []
    to_verify: list[Path] = []
    to_archive: list[Path] = []

    storage_v1 = _read_json_dict(local_dir / "storage.json")
    sync_v1 = _read_json_dict(local_dir / "sync.json")
    ui_v1 = _read_json_dict(local_dir / "ui.json")
    dash_v1 = _read_json_dict(local_dir / "dashboard.json")
    ai_v1 = _read_json_dict(local_dir / "ai.json")

    # ── Step 1: device.json FIRST so active_config_dir resolves properly ──
    device_path = local_dir / "device.json"
    has_device_sources = any(name in local_legacy for name in ("storage.json", "sync.json")) or (
        "onboarding_completed" in dash_v1
    )
    if has_device_sources and (overwrite_v2 or not device_path.is_file()):
        device_payload = default_device_config()
        if storage_v1:
            mode = storage_v1.get("mode")
            if mode in ("local", "sync_root", "custom_root"):
                device_payload["storage"]["mode"] = mode
            if isinstance(storage_v1.get("configs_subfolder"), str):
                device_payload["storage"]["configs_subfolder"] = (
                    storage_v1["configs_subfolder"] or DEFAULT_SYNC_CONFIGS_SUBFOLDER
                )
            if mode == "custom_root" and isinstance(storage_v1.get("custom_path"), str) and storage_v1["custom_path"].strip():
                device_payload["storage"]["custom_path"] = storage_v1["custom_path"].strip()
        if sync_v1:
            for key in (
                "icloud_subfolder",
                "watch_icloud",
                "watch_custom_folder",
                "custom_sync_path",
                "watch_downloads",
                "downloads_prefix",
                "xml_replace_window",
                "xml_replace_window_days",
            ):
                if key in sync_v1:
                    val = sync_v1[key]
                    if key == "downloads_prefix" and isinstance(val, str) and val.strip().lower() == "healthsave":
                        val = "corbase-"
                    device_payload["sync"][key] = val
            has_v2_sync_keys = any(
                k in sync_v1 for k in ("watch_icloud", "watch_custom_folder", "custom_sync_path")
            )
            if not has_v2_sync_keys and isinstance(sync_v1.get("icloud_subfolder"), str) and sync_v1["icloud_subfolder"].strip():
                try:
                    from app.ingest.sync_config import sanitize_subfolder

                    loaded_sub = sanitize_subfolder(sync_v1["icloud_subfolder"])
                    legacy_dir = Path(get_settings().icloud_root_dir) / loaded_sub
                    if legacy_dir.is_dir():
                        device_payload["sync"]["watch_custom_folder"] = True
                        device_payload["sync"]["custom_sync_path"] = str(legacy_dir.resolve())
                except Exception as exc:
                    logger.warning(
                        "Migration skipped legacy sync.json icloud_subfolder %r: %s",
                        sync_v1["icloud_subfolder"],
                        exc,
                    )
                    skipped.append("sync.icloud_subfolder")
        if "onboarding_completed" in dash_v1:
            device_payload["onboarding_completed"] = bool(dash_v1.get("onboarding_completed", False))
        device_payload["version"] = CONFIG_VERSION
        atomic_write_json(device_path, device_payload, mode=0o600)
        written.append("device.json")
        to_verify.append(device_path)
    for src_name in ("storage.json", "sync.json"):
        if src_name in local_legacy:
            to_archive.append(local_legacy[src_name])

    # Re-resolve active_config_dir now that device.json exists
    active_dir = get_active_config_dir() if local_config_dir is None else local_dir

    # ── Step 2: secrets.json (0o600) ──
    secrets_path = local_dir / "secrets.json"
    raw_api_key = ai_v1.get("api_key")
    api_key_clean = raw_api_key.strip() if isinstance(raw_api_key, str) else ""
    if ("ai.json" in local_legacy or api_key_clean) and (overwrite_v2 or not secrets_path.is_file()):
        if api_key_clean:
            atomic_write_json(
                secrets_path,
                {"version": CONFIG_VERSION, "gemini_api_key": api_key_clean},
                mode=0o600,
            )
            written.append("secrets.json")
            to_verify.append(secrets_path)
    elif overwrite_v2 and "ai.json" in local_legacy and not api_key_clean:
        atomic_write_json(
            secrets_path,
            {"version": CONFIG_VERSION, "gemini_api_key": ""},
            mode=0o600,
        )
        written.append("secrets.json")
        to_verify.append(secrets_path)

    # ── Step 3: preferences.json (do NOT overwrite existing cloud preferences unless overwrite_v2) ──
    prefs_path = active_dir / "preferences.json"
    has_pref_sources = any(name in local_legacy for name in ("ui.json", "dashboard.json", "ai.json"))
    if has_pref_sources and (overwrite_v2 or not prefs_path.is_file()):
        prefs_payload: dict[str, Any] = {
            "version": CONFIG_VERSION,
            "lang": ui_v1.get("lang") if ui_v1.get("lang") in VALID_UI_LANGS else "en",
        }
        if ui_v1.get("theme") in VALID_UI_THEMES:
            prefs_payload["theme"] = ui_v1["theme"]
        if isinstance(ui_v1.get("units"), dict):
            prefs_payload["units"] = normalize_ui_units(ui_v1["units"], strict=False)

        dash_sec = _default_dashboard_section()
        if dash_v1:
            dash_sec["profile_preset"] = _sanitize_profile_preset(dash_v1.get("profile_preset"), strict=False)
            dashboards = _sanitize_dashboards(dash_v1.get("dashboards"), strict=False)
            if not dashboards:
                legacy_layout = _sanitize_summary_layout(dash_v1.get("summary_layout"))
                if legacy_layout is not None:
                    dashboards = [
                        {
                            "id": "default",
                            "preset_key": None,
                            "name": None,
                            "layout": legacy_layout,
                        }
                    ]
            dash_sec["dashboards"] = dashboards
            if dashboards:
                raw_active = dash_v1.get("active_dashboard_id")
                ids = {t["id"] for t in dashboards}
                dash_sec["active_dashboard_id"] = (
                    raw_active if isinstance(raw_active, str) and raw_active in ids else dashboards[0]["id"]
                )
            dash_sec["version"] = DASHBOARD_SCHEMA_VERSION
        prefs_payload["dashboard"] = dash_sec

        ai_sec = _default_ai_section()
        if ai_v1:
            if isinstance(ai_v1.get("model"), str) and ai_v1["model"].strip():
                ai_sec["model"] = ai_v1["model"].strip()
            if isinstance(ai_v1.get("enabled_models"), list):
                ai_sec["enabled_models"] = [
                    str(m).strip() for m in ai_v1["enabled_models"] if isinstance(m, str) and m.strip()
                ]
            if ai_v1.get("response_style") in ("concise", "detailed"):
                ai_sec["response_style"] = ai_v1["response_style"]
            if isinstance(ai_v1.get("share_journal_with_ai"), bool):
                ai_sec["share_journal_with_ai"] = ai_v1["share_journal_with_ai"]
        prefs_payload["ai"] = ai_sec

        atomic_write_json(prefs_path, prefs_payload, mode=0o600)
        written.append("preferences.json")
        to_verify.append(prefs_path)

    for src_name in ("ui.json", "dashboard.json", "ai.json"):
        if src_name in local_legacy:
            to_archive.append(local_legacy[src_name])

    # ── Step 4: athlete.yaml -> athlete.json (do NOT overwrite existing cloud athlete.json) ──
    athlete_json_path = active_dir / "athlete.json"
    candidate_yamls: list[Path] = []
    if (active_dir / "athlete.yaml").is_file():
        candidate_yamls.append(active_dir / "athlete.yaml")
    if (local_dir / "athlete.yaml").is_file() and (local_dir / "athlete.yaml") not in candidate_yamls:
        candidate_yamls.append(local_dir / "athlete.yaml")

    if candidate_yamls:
        src_yaml = candidate_yamls[0]
        if overwrite_v2 or not athlete_json_path.is_file():
            yaml_data = _read_yaml_dict(src_yaml)
            if yaml_data is not None:
                ordered = {
                    "version": CONFIG_VERSION,
                    **{k: v for k, v in yaml_data.items() if k != "version"},
                }
                atomic_write_json(athlete_json_path, ordered, mode=0o600)
                written.append("athlete.json")
                to_verify.append(athlete_json_path)
                to_archive.extend(candidate_yamls)
        else:
            # athlete.json already exists (e.g., cloud synced) — safely archive stale athlete.yaml
            to_archive.extend(candidate_yamls)

    for example_yaml in (local_dir / "athlete.example.yaml", active_dir / "athlete.example.yaml"):
        if example_yaml.is_file():
            to_archive.append(example_yaml)

    # ── Step 5: Verify all written v2 files before archiving v1 files ──
    for v2_path in to_verify:
        if not _verify_v2_json(v2_path):
            logger.error("v2 migration verification failed for %s; skipping v1 archive", v2_path)
            return {"migrated": False, "written": written, "archived": []}

    archived: list[str] = []
    seen_paths: set[str] = set()
    for src in to_archive:
        key = str(src)
        if key in seen_paths or not src.is_file():
            continue
        seen_paths.add(key)
        try:
            _archive_file(src, archive_dir)
            archived.append(src.name)
        except OSError as exc:
            logger.warning("Failed to archive legacy config %s: %s", src, exc)

    if written or archived:
        logger.info("Migrated configs v1 -> v2 (written=%s, archived=%s)", written, archived)
    summary: dict[str, Any] = {
        "migrated": bool(written or archived),
        "written": written,
        "archived": archived,
    }
    if skipped:
        summary["skipped"] = skipped
    return summary
