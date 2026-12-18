"""Athlete configuration inspection and update endpoints."""

from __future__ import annotations

import asyncio
import os
import tempfile
from datetime import date as DateType
from pathlib import Path
from typing import Any, Literal, Optional

import yaml
from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from app.analytics.pipeline import recompute_analytics
from app.analytics.scheduler import analytics_scheduler
from app.ingest.watcher import watcher
from app.storage import (
    StorageConflictError,
    apply_storage_settings,
    browse_storage_directory,
    create_storage_directory,
    get_athlete_config_path,
    get_display_config_path,
    get_local_config_dir,
    get_storage_status,
    inspect_storage_target,
    load_dashboard_config,
    load_ui_preferences,
    safe_chmod,
    save_dashboard_config,
    save_ui_preferences,
)

router = APIRouter(prefix="/api/config", tags=["config"])


class PersonalConfig(BaseModel):
    age: int = Field(ge=10, le=110)
    gender: Literal["male", "female"] = "male"
    hrv_baseline_days: int = Field(ge=7, le=365)
    hrv_night_hours: tuple[int, int] = (22, 9)
    resting_hr_baseline_days: int = Field(ge=7, le=365)
    rr_baseline_days: int = Field(ge=3, le=180)
    rr_spike_threshold: float = Field(gt=0.1, le=10.0)
    wrist_temp_baseline_days: int = Field(ge=7, le=365)
    wrist_temp_spike_threshold: float = Field(gt=0.05, le=5.0)
    deep_sleep_goal_min: int = Field(ge=10, le=300)
    rem_sleep_goal_min: int = Field(ge=10, le=300)
    total_sleep_goal_min: int = Field(ge=180, le=720)
    max_safe_asymmetry: float = Field(gt=0.1, le=25.0)
    max_hard_asymmetry: float = Field(gt=0.1, le=35.0)
    max_hr: int = Field(ge=120, le=230)
    marathon_goal: Optional[str] = None
    calibration_factor: float = Field(gt=0.5, le=2.0)

    @field_validator("marathon_goal", mode="before")
    @classmethod
    def check_marathon_goal(cls, v: Any) -> Optional[str]:
        import re

        if v is None:
            return None
        s = str(v).strip()
        if not s or s in ("0", "0:00", "0:00:00"):
            return None
        if not re.match(r"^\d{1,2}:\d{2}(:\d{2})?$", s):
            raise ValueError("Marathon goal must match H:MM:SS (e.g. 3:30:00) or be left empty.")
        parts = [int(p) for p in s.split(":")]
        if len(parts) == 3:
            h, m, sec = parts
            if m >= 60 or sec >= 60 or (h == 0 and m == 0 and sec == 0):
                raise ValueError("Marathon goal must match H:MM:SS with minutes/seconds under 60.")
        else:
            m, sec = parts
            if sec >= 60 or (m == 0 and sec == 0):
                raise ValueError("Marathon goal must match H:MM:SS with minutes/seconds under 60.")
        return s

    @field_validator("hrv_night_hours")
    @classmethod
    def check_night_hours(cls, v: tuple[int, int]) -> tuple[int, int]:
        if not (0 <= v[0] <= 23 and 0 <= v[1] <= 23):
            raise ValueError("hrv_night_hours values must be between 0 and 23.")
        return v

    @model_validator(mode="after")
    def check_asymmetry(self) -> "PersonalConfig":
        if self.max_safe_asymmetry >= self.max_hard_asymmetry:
            raise ValueError("max_safe_asymmetry must be lower than max_hard_asymmetry.")
        return self


class ReferenceRaceConfig(BaseModel):
    date: Optional[DateType] = None
    time: Optional[str] = None
    distance_km: float = Field(default=42.195, gt=1.0, le=300.0)

    @field_validator("time")
    @classmethod
    def check_time(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v == "":
            return None
        import re

        s = v.strip()
        if not s:
            return None
        if not re.match(r"^\d{1,2}:\d{2}(:\d{2})?$", s):
            raise ValueError("Reference race time must match H:MM:SS or MM:SS.")
        parts = [int(p) for p in s.split(":")]
        if len(parts) == 3:
            h, m, sec = parts
            if m >= 60 or sec >= 60 or (h == 0 and m == 0 and sec == 0):
                raise ValueError("Reference race time must have minutes/seconds under 60.")
        else:
            m, sec = parts
            if sec >= 60 or (m == 0 and sec == 0):
                raise ValueError("Reference race time must have minutes/seconds under 60.")
        return s


class RecoveryWeightsConfig(BaseModel):
    hrv: float = Field(ge=0.0, le=1.0)
    sleep: float = Field(ge=0.0, le=1.0)
    rhr: float = Field(ge=0.0, le=1.0)
    stress: float = Field(ge=0.0, le=1.0)

    @model_validator(mode="after")
    def check_sum(self) -> "RecoveryWeightsConfig":
        total = self.hrv + self.sleep + self.rhr + self.stress
        if abs(total - 1.0) > 0.01:
            raise ValueError(f"Recovery weights must sum to 1.00 (currently {total:.2f}).")
        return self


class AcwrConfig(BaseModel):
    acute_days: int = Field(ge=2, le=30)
    chronic_days: int = Field(ge=14, le=120)
    seed_days: int = Field(ge=7, le=90)
    sweet_spot_low: float = Field(gt=0.1, lt=2.0)
    sweet_spot_high: float = Field(gt=0.5, lt=3.0)
    danger_threshold: float = Field(gt=0.8, lt=4.0)
    detraining_below: float = Field(ge=0.0, lt=1.5)
    target_acwr: float = Field(gt=0.5, lt=2.0)
    max_weekly_increase: float = Field(gt=0.0, le=1.0)
    max_gap_fill_days: int = Field(ge=0, le=60)

    @model_validator(mode="after")
    def check_bands(self) -> "AcwrConfig":
        if not (self.sweet_spot_low < self.sweet_spot_high < self.danger_threshold):
            raise ValueError("ACWR bands must satisfy sweet_spot_low < sweet_spot_high < danger_threshold.")
        return self


class ReadinessGateConfig(BaseModel):
    go_recovery_min: float = Field(ge=0.0, le=100.0)
    caution_recovery_min: float = Field(ge=0.0, le=100.0)
    low_days_nogo: int = Field(ge=1, le=14)
    trend_window_days: int = Field(ge=1, le=14)
    hrv_z_caution: float = Field(ge=-4.0, le=2.0)

    @model_validator(mode="after")
    def check_thresholds(self) -> "ReadinessGateConfig":
        if self.caution_recovery_min >= self.go_recovery_min:
            raise ValueError("caution_recovery_min must be lower than go_recovery_min.")
        return self


class RunVdotConfig(BaseModel):
    window_days: int = Field(ge=7, le=180)
    min_runs: int = Field(ge=1, le=30)
    min_distance_km: float = Field(ge=0.5, le=42.2)
    min_duration_min: float = Field(ge=5.0, le=240.0)
    calibration_factor: float = Field(gt=0.5, le=2.0)


class AthleteConfig(BaseModel):
    personal: PersonalConfig
    reference_race: Optional[ReferenceRaceConfig] = None
    recovery_weights: RecoveryWeightsConfig
    acwr: AcwrConfig
    workout_intensity: dict[str, float]
    readiness_gate: ReadinessGateConfig
    run_vdot: RunVdotConfig
    gap_lookback_days: int = Field(default=90, ge=7, le=365)


class AthleteConfigUpdateRequest(BaseModel):
    config: AthleteConfig
    recompute: bool = False


_DEFAULT_ATHLETE_CONFIG: dict[str, Any] = {
    "personal": {
        "age": 35,
        "gender": "male",
        "hrv_baseline_days": 60,
        "hrv_night_hours": [22, 9],
        "resting_hr_baseline_days": 30,
        "rr_baseline_days": 14,
        "rr_spike_threshold": 1.5,
        "wrist_temp_baseline_days": 30,
        "wrist_temp_spike_threshold": 0.5,
        "deep_sleep_goal_min": 60,
        "rem_sleep_goal_min": 90,
        "total_sleep_goal_min": 480,
        "max_safe_asymmetry": 3.0,
        "max_hard_asymmetry": 5.0,
        "max_hr": 185,
        "marathon_goal": "3:30:00",
        "calibration_factor": 1.0,
    },
    "reference_race": None,
    "recovery_weights": {
        "hrv": 0.45,
        "rhr": 0.30,
        "sleep": 0.25,
        "stress": 0.0,
    },
    "acwr": {
        "acute_days": 7,
        "chronic_days": 42,
        "seed_days": 28,
        "sweet_spot_low": 0.8,
        "sweet_spot_high": 1.3,
        "danger_threshold": 1.5,
        "detraining_below": 0.5,
        "target_acwr": 1.1,
        "max_weekly_increase": 0.15,
        "max_gap_fill_days": 14,
    },
    "workout_intensity": {
        "HKWorkoutActivityTypeRunning": 2.0,
        "HKWorkoutActivityTypeCycling": 1.3,
        "HKWorkoutActivityTypeWalking": 0.7,
        "HKWorkoutActivityTypeTraditionalStrengthTraining": 1.2,
        "HKWorkoutActivityTypeFunctionalStrengthTraining": 1.3,
        "HKWorkoutActivityTypeHighIntensityIntervalTraining": 2.5,
        "HKWorkoutActivityTypeYoga": 0.5,
        "HKWorkoutActivityTypeSwimming": 1.5,
        "HKWorkoutActivityTypeOther": 1.0,
        "default": 1.0,
    },
    "readiness_gate": {
        "go_recovery_min": 45,
        "caution_recovery_min": 35,
        "low_days_nogo": 3,
        "trend_window_days": 4,
        "hrv_z_caution": -0.5,
    },
    "run_vdot": {
        "window_days": 42,
        "min_runs": 3,
        "min_distance_km": 3.0,
        "min_duration_min": 15,
        "calibration_factor": 1.0,
    },
    "gap_lookback_days": 90,
}


def _load_raw_athlete_config(path: Path) -> AthleteConfig:
    if not path.exists():
        example_path = path.parent / "athlete.example.yaml"
        if not example_path.exists():
            local_example = get_local_config_dir() / "athlete.example.yaml"
            if local_example.exists():
                example_path = local_example
        if example_path.exists():
            raw = yaml.safe_load(example_path.read_text(encoding="utf-8")) or _DEFAULT_ATHLETE_CONFIG
        else:
            raw = _DEFAULT_ATHLETE_CONFIG
        _atomic_write_yaml(path, raw)
    else:
        raw = yaml.safe_load(path.read_text(encoding="utf-8")) or _DEFAULT_ATHLETE_CONFIG
    return AthleteConfig.model_validate(raw)


def _atomic_write_yaml(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = yaml.safe_dump(data, sort_keys=False, allow_unicode=True, default_flow_style=False)
    fd, tmp_name = tempfile.mkstemp(prefix=".athlete_", suffix=".yaml.tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        safe_chmod(tmp_name, 0o600)
        os.replace(tmp_name, path)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


@router.get("/athlete")
def get_athlete_config() -> dict[str, Any]:
    athlete_path = get_athlete_config_path()
    model = _load_raw_athlete_config(athlete_path)
    return {
        "path": get_display_config_path("athlete.yaml"),
        "config": model.model_dump(mode="json"),
    }


@router.put("/athlete")
async def update_athlete_config(req: AthleteConfigUpdateRequest) -> dict[str, Any]:
    athlete_path = get_athlete_config_path()
    payload = req.config.model_dump(mode="python")
    # Convert tuple -> list so yaml.safe_dump emits standard YAML sequences
    payload["personal"]["hrv_night_hours"] = list(payload["personal"]["hrv_night_hours"])
    if payload.get("reference_race") and payload["reference_race"].get("date") is None:
        payload["reference_race"] = None

    try:
        _atomic_write_yaml(athlete_path, payload)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to write config file: {exc}") from exc

    analytics_res = None
    if req.recompute:
        analytics_res = await asyncio.to_thread(recompute_analytics)

    return {
        "saved": True,
        "path": get_display_config_path("athlete.yaml"),
        "config": req.config.model_dump(mode="json"),
        "analytics": analytics_res,
    }


class StoragePreviewRequest(BaseModel):
    mode: Literal["local", "sync_root", "custom_root"]
    configs_subfolder: Optional[str] = None
    custom_path: Optional[str] = None


class StorageUpdateRequest(BaseModel):
    mode: Literal["local", "sync_root", "custom_root"]
    configs_subfolder: Optional[str] = None
    custom_path: Optional[str] = None
    strategy: Literal["auto", "copy_to_target", "use_existing", "overwrite_target"] = "auto"
    set_sync_data_subfolder: Optional[str] = None


@router.get("/storage")
def get_config_storage_status() -> dict[str, Any]:
    """Return active user-data storage mode, mounted status, and managed config files."""
    return get_storage_status()


@router.post("/storage/preview")
def preview_config_storage(req: StoragePreviewRequest) -> dict[str, Any]:
    """Inspect a target storage location for existing files prior to switching."""
    try:
        return inspect_storage_target(req.mode, req.configs_subfolder, custom_path=req.custom_path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/storage", response_model=None)
async def update_config_storage(req: StorageUpdateRequest) -> dict[str, Any] | JSONResponse:
    """Switch config storage location with conflict protection and non-destructive migration."""
    try:
        res = apply_storage_settings(
            mode=req.mode,
            configs_subfolder=req.configs_subfolder,
            strategy=req.strategy,
            set_sync_data_subfolder=req.set_sync_data_subfolder,
            custom_path=req.custom_path,
        )
    except StorageConflictError as exc:
        return JSONResponse(
            status_code=409,
            content={"detail": str(exc), "preview": exc.preview},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to switch config storage: {exc}") from exc

    if req.set_sync_data_subfolder and req.set_sync_data_subfolder.strip():
        watcher.reset_cache()
        scan_results = await asyncio.to_thread(watcher.scan_once)
        if any(
            r.get("status") == "success"
            and (r.get("rows_inserted", 0) > 0 or r.get("workouts_upserted", 0) > 0)
            for r in scan_results
        ):
            analytics_scheduler.schedule(delay_seconds=5.0)
    elif req.strategy == "use_existing" and get_athlete_config_path().exists():
        analytics_scheduler.schedule(delay_seconds=3.0)

    return res


@router.get("/storage/browse")
def browse_config_storage_dirs(
    root: Literal["sync_root", "custom_root"] = "sync_root",
    path: str = "",
) -> dict[str, Any]:
    """Browse subfolders inside a mounted sync root or custom storage folder."""
    try:
        return browse_storage_directory(root, path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class StorageMkdirRequest(BaseModel):
    root: Literal["sync_root", "custom_root"] = "sync_root"
    parent_path: str = ""
    name: str


@router.post("/storage/mkdir")
def create_config_storage_dir(req: StorageMkdirRequest) -> dict[str, Any]:
    """Create a subfolder inside a mounted sync root or custom storage folder."""
    try:
        return create_storage_directory(req.root, req.parent_path, req.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to create folder: {exc}") from exc


class UiPreferencesUpdateRequest(BaseModel):
    theme: Optional[Literal["dark", "light"]] = None
    lang: Optional[Literal["en", "ru"]] = None


@router.get("/ui")
def get_ui_preferences() -> dict[str, Any]:
    """Return persisted UI preferences (theme & language) with dark + English defaults."""
    return load_ui_preferences()


@router.put("/ui")
def update_ui_preferences(req: UiPreferencesUpdateRequest) -> dict[str, Any]:
    """Persist UI preferences (theme & language) to local config/ui.json."""
    try:
        return save_ui_preferences(theme=req.theme, lang=req.lang)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save UI preferences: {exc}") from exc


class SummaryLayoutModel(BaseModel):
    hero: list[str] = Field(default_factory=list)
    kpi: list[str] = Field(default_factory=list)
    extra: list[str] = Field(default_factory=list)
    show_workouts: bool = True


class DashboardConfigUpdateRequest(BaseModel):
    summary_layout: Optional[SummaryLayoutModel] = None
    reset_layout: bool = False
    onboarding_completed: Optional[bool] = None


@router.get("/dashboard")
def get_dashboard_config() -> dict[str, Any]:
    """Return persisted Summary dashboard layout and first-run onboarding state."""
    return load_dashboard_config()


@router.put("/dashboard")
def update_dashboard_config(req: DashboardConfigUpdateRequest) -> dict[str, Any]:
    """Persist Summary dashboard layout and/or first-run onboarding state."""
    try:
        return save_dashboard_config(
            summary_layout=req.summary_layout.model_dump() if req.summary_layout is not None else None,
            clear_summary_layout=req.reset_layout,
            onboarding_completed=req.onboarding_completed,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save dashboard preferences: {exc}") from exc
