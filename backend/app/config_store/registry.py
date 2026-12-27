"""Single source of truth for Corbase v2 config files, scopes, backup, and reset rules."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Optional

CONFIG_VERSION = 1


@dataclass(frozen=True)
class ConfigSpec:
    filename: str
    scope: Literal["synced", "local", "secret"]
    owner: Literal["backend", "tauri"] = "backend"
    in_backup: bool = True
    in_reset: bool = True
    chmod: Optional[int] = 0o600


CONFIG_REGISTRY: tuple[ConfigSpec, ...] = (
    ConfigSpec("athlete.json", "synced"),
    ConfigSpec("preferences.json", "synced"),
    ConfigSpec("training_plan.json", "synced"),
    ConfigSpec("journal.json", "synced"),
    ConfigSpec("journal_tags.json", "synced"),
    ConfigSpec("device.json", "local"),
    ConfigSpec("desktop.json", "local", owner="tauri", chmod=None),
    ConfigSpec("secrets.json", "secret", in_backup=False),
)

CONFIG_SPECS_BY_NAME: dict[str, ConfigSpec] = {spec.filename: spec for spec in CONFIG_REGISTRY}

MANAGED_CONFIG_FILES: tuple[str, ...] = tuple(
    spec.filename for spec in CONFIG_REGISTRY if spec.scope == "synced"
)
LOCAL_ONLY_CONFIG_FILES: tuple[str, ...] = tuple(
    spec.filename for spec in CONFIG_REGISTRY if spec.scope in ("local", "secret")
)
LOCAL_BACKUP_CONFIG_FILES: tuple[str, ...] = tuple(
    spec.filename
    for spec in CONFIG_REGISTRY
    if spec.scope in ("local", "secret") and spec.in_backup
)

LEGACY_V1_CONFIG_FILES: tuple[str, ...] = (
    "athlete.yaml",
    "athlete.example.yaml",
    "storage.json",
    "sync.json",
    "ui.json",
    "dashboard.json",
    "ai.json",
)
LEGACY_V1_MANAGED_FILES: tuple[str, ...] = (
    "athlete.yaml",
    "training_plan.json",
    "journal.json",
    "journal_tags.json",
)
LEGACY_V1_ARCHIVE_DIR = ".legacy-v1-archive"

RESET_LOCAL_CONFIG_FILES: tuple[str, ...] = tuple(
    dict.fromkeys(
        [
            *(spec.filename for spec in CONFIG_REGISTRY if spec.in_reset),
            *LEGACY_V1_CONFIG_FILES,
        ]
    )
)
