"""Application configuration via environment variables."""

from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_admin_url: str = "postgresql://health_admin:health_local_admin_pass@db:5432/apple_health"
    database_writer_url: str = "postgresql://health_writer:health_local_writer_pass@db:5432/apple_health"
    database_ro_url: str = "postgresql://health_ro:health_local_ro_pass@db:5432/apple_health"

    user_tz: str = "UTC"
    athlete_config_path: Path = Path("/app/config/athlete.yaml")
    inbox_dir: Path = Path("/data/inbox")
    downloads_dir: Path = Path("/data/downloads")
    icloud_root_dir: Path = Path("/data/icloud")
    export_xml_path: Path = Path("/data/export.xml")
    sync_config_path: Path = Path("/app/config/sync.json")
    storage_config_path: Path = Path("/app/config/storage.json")
    ai_config_path: Path = Path("/app/config/ai.json")
    journal_tags_path: Path = Path("/app/config/journal_tags.json")
    journal_entries_path: Path = Path("/app/config/journal.json")
    training_plan_path: Path = Path("/app/config/training_plan.json")
    default_icloud_subfolder: str = "Health Monitor/Sync Data"
    default_watch_downloads: bool = True
    default_downloads_prefix: str = "healthsave"
    sync_root_label: str = "Sync Folder"
    custom_storage_dir: Path = Path("/data/custom-storage")
    custom_storage_enabled: str = ""
    custom_storage_label: str = "Custom Folder"
    migrations_dir: Path = Path("/app/migrations")

    analytics_debounce_seconds: int = 15

    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    cors_origins: str = "http://localhost:8080,http://127.0.0.1:8080,http://localhost:5173"

    watcher_poll_seconds: int = 15


@lru_cache
def get_settings() -> Settings:
    return Settings()
