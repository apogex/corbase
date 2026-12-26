"""Athlete configuration JSON persistence (with Stage 1 silent YAML read-fallback)."""

from __future__ import annotations

import json
import logging
from datetime import date, datetime
from pathlib import Path
from typing import Any, Optional

from app.config_store.registry import CONFIG_VERSION
from app.config_store.storage import get_athlete_config_path
from app.fs_atomic import atomic_write_json

logger = logging.getLogger(__name__)


def _json_safe(obj: Any) -> Any:
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, date):
        return obj.isoformat()
    if isinstance(obj, dict):
        return {str(k): _json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_json_safe(v) for v in obj]
    return obj


def _read_yaml_fallback(path: Path) -> Optional[dict[str, Any]]:
    """Silent Stage 1 read-fallback for legacy athlete.yaml (removed in v2.2.0+)."""
    if not path.is_file():
        return None
    try:
        import yaml

        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return _json_safe(data)
    except Exception as exc:
        logger.warning("Failed to parse legacy YAML athlete config %s: %s", path, exc)
    return None


def load_athlete_dict(path: Optional[Path] = None) -> Optional[dict[str, Any]]:
    """Load athlete.json as a dict; fall back silently to sibling athlete.yaml when missing."""
    target = Path(path) if path is not None else get_athlete_config_path()

    if target.suffix.lower() in (".yaml", ".yml"):
        # Explicit YAML path (e.g. legacy test or fallback)
        return _read_yaml_fallback(target)

    if target.is_file():
        try:
            data = json.loads(target.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception as exc:
            logger.warning("Failed to parse athlete JSON config %s: %s", target, exc)

    # Silent Stage 1 fallback to sibling athlete.yaml
    sibling_yaml = target.with_suffix(".yaml")
    return _read_yaml_fallback(sibling_yaml)


def save_athlete_dict(data: dict[str, Any], path: Optional[Path] = None) -> dict[str, Any]:
    """Write athlete.json atomically with unified version: 1 and mode 0o600."""
    target = Path(path) if path is not None else get_athlete_config_path()
    payload = _json_safe(data)
    if not isinstance(payload, dict):
        raise ValueError("Athlete config payload must be a JSON object.")
    # Ensure unified version: 1 is always first key
    ordered = {"version": CONFIG_VERSION, **{k: v for k, v in payload.items() if k != "version"}}
    atomic_write_json(target, ordered, mode=0o600)
    return ordered
