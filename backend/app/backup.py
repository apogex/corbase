"""Full Corbase backup (DuckDB + all configs), mandatory AES-256-GCM encryption, rotation, and legacy restore."""

from __future__ import annotations

import argparse
import io
import json
import logging
import os
import re
import shutil
import struct
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import duckdb

from app.catalog.seed import seed_catalog
from app.config import get_settings
from app.config_store.device import (
    DEFAULT_SYNC_CONFIGS_SUBFOLDER,
    _default_ai_device_section,
    load_device_ai_config,
)
from app.config_store.migration import migrate_configs_v1_to_v2
from app.config_store.preferences import (
    DASHBOARD_SCHEMA_VERSION,
    _build_preferences_payload,
    _default_dashboard_section,
    _extract_ai_preferences,
    _extract_dashboard_config,
    _extract_ui_preferences,
    load_ai_preferences,
    normalize_ai_quick_prompts,
)
from app.config_store.registry import (
    LEGACY_V1_ARCHIVE_DIR,
    LEGACY_V1_CONFIG_FILES,
    LEGACY_V1_MANAGED_FILES,
    LOCAL_BACKUP_CONFIG_FILES,
    MANAGED_CONFIG_FILES,
    RESET_LOCAL_CONFIG_FILES,
)
from app.config_store.secrets import (
    clear_all_secrets,
    migrate_file_secrets_to_keychain,
)
from app.db import (
    checkpoint_and_copy,
    open_ro_connection,
    open_writer_connection,
    replace_database_file,
    wipe_database_file,
)
from app.fs_atomic import atomic_write_bytes, safe_chmod
from app.storage import (
    get_active_config_dir,
    get_local_config_dir,
    get_storage_status,
)

logger = logging.getLogger(__name__)

DEFAULT_BACKUP_KEEP_COUNT = 14
BACKUP_SUFFIXES: tuple[str, ...] = (".corbase", ".zip", ".duckdb")
_BACKUP_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,112}\.(?:corbase|zip|duckdb)$")
_REQUIRED_TABLES = frozenset({"metric_catalog", "health_samples", "workouts", "schema_migrations"})

_V1_ONLY_LOCAL_FILES: frozenset[str] = frozenset({"storage.json", "sync.json", "ui.json", "dashboard.json", "ai.json"})
# Exclude secrets.json from auto-restore by default so untrusted legacy .zip archives cannot overwrite Keychain keys.
_ALLOWED_LOCAL_SET = frozenset(LOCAL_BACKUP_CONFIG_FILES) | _V1_ONLY_LOCAL_FILES
_ALLOWED_MANAGED_SET = frozenset(MANAGED_CONFIG_FILES) | frozenset(LEGACY_V1_MANAGED_FILES)
_V2_CONFIG_NAMES = frozenset({"athlete.json", "preferences.json", "device.json", "secrets.json"})

_MAX_CONFIG_MEMBER_BYTES = 32 * 1024 * 1024
_MAX_BACKUP_DB_BYTES = 4 * 1024 * 1024 * 1024
_COPY_CHUNK_BYTES = 1024 * 1024


def _copy_member_bounded(src: Any, dst: Any, max_bytes: int, label: str) -> int:
    total = 0
    while True:
        chunk = src.read(_COPY_CHUNK_BYTES)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise ValueError(f"{label} exceeds maximum allowed uncompressed size.")
        dst.write(chunk)
    return total


def _read_member_bounded(zf: zipfile.ZipFile, info: zipfile.ZipInfo, max_bytes: int, label: str) -> bytes:
    chunks: list[bytes] = []
    total = 0
    with zf.open(info, "r") as src:
        while True:
            chunk = src.read(_COPY_CHUNK_BYTES)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise ValueError(f"{label} exceeds maximum allowed size.")
            chunks.append(chunk)
    return b"".join(chunks)

_ENC_MAGIC = b"CBKP"
_ENC_VERSION = 1
_ENC_ITERATIONS = 600_000
_MIN_PASSWORD_LEN = 8
_ENC_CHUNK_BYTES = 4 * 1024 * 1024
_ENC_HEADER_FMT = ">4sBI16s12s"
_ENC_HEADER_SIZE = struct.calcsize(_ENC_HEADER_FMT)
_ENC_CHUNK_HDR_FMT = ">BI"
_ENC_CHUNK_HDR_SIZE = struct.calcsize(_ENC_CHUNK_HDR_FMT)


def _derive_key(password: str, salt: bytes, iterations: int) -> bytes:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=iterations,
    )
    return kdf.derive(password.encode("utf-8"))


def _chunk_nonce(base_nonce: bytes, chunk_idx: int) -> bytes:
    return base_nonce[:8] + struct.pack(">I", chunk_idx)


class _EncryptedBackupStream:
    """Non-seekable streaming AES-256-GCM writer producing CBKP v1 chunked backups."""

    def __init__(
        self,
        dst_path: Path,
        password: str,
        *,
        _allow_legacy_password: bool = False,
    ) -> None:
        min_len = 4 if _allow_legacy_password else _MIN_PASSWORD_LEN
        if not isinstance(password, str) or not password.strip() or len(password) < min_len:
            raise ValueError(f"Password must be at least {min_len} characters.")

        salt = os.urandom(16)
        self._base_nonce = os.urandom(12)
        key = _derive_key(password, salt, _ENC_ITERATIONS)
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        self._cipher = AESGCM(key)
        self._dst_path = dst_path
        self._dst_path.parent.mkdir(parents=True, exist_ok=True)
        fd, self._tmp_name = tempfile.mkstemp(
            prefix=f".{dst_path.stem}_",
            suffix=f"{dst_path.suffix}.tmp",
            dir=str(dst_path.parent),
        )
        self._fh = os.fdopen(fd, "wb")
        self._buf = bytearray()
        self._chunk_idx = 0
        self._plain_bytes = 0
        self._finalized = False
        self._aborted = False
        try:
            self._fh.write(
                struct.pack(_ENC_HEADER_FMT, _ENC_MAGIC, _ENC_VERSION, _ENC_ITERATIONS, salt, self._base_nonce)
            )
        except Exception:
            self.abort()
            raise

    def __enter__(self) -> "_EncryptedBackupStream":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if not self._finalized:
            self.abort()

    def writable(self) -> bool:
        return True

    def readable(self) -> bool:
        return False

    def seekable(self) -> bool:
        return False

    def seek(self, offset: int, whence: int = 0) -> int:
        raise io.UnsupportedOperation("seek")

    def tell(self) -> int:
        return self._plain_bytes

    def _emit_chunk(self, payload: bytes, is_final: int) -> None:
        aad = b"corbase-backup-v1:" + struct.pack(">I", self._chunk_idx) + bytes([is_final])
        ct = self._cipher.encrypt(_chunk_nonce(self._base_nonce, self._chunk_idx), payload, aad)
        self._fh.write(struct.pack(_ENC_CHUNK_HDR_FMT, is_final, len(ct)))
        self._fh.write(ct)
        self._chunk_idx += 1

    def write(self, data: bytes | bytearray | memoryview) -> int:
        if self._finalized or self._aborted:
            raise ValueError("Cannot write to closed encrypted backup stream.")
        view = memoryview(data)
        n = len(view)
        if n == 0:
            return 0
        self._buf.extend(view)
        self._plain_bytes += n
        chunk_size = _ENC_CHUNK_BYTES
        while len(self._buf) > chunk_size:
            chunk = bytes(self._buf[:chunk_size])
            del self._buf[:chunk_size]
            self._emit_chunk(chunk, is_final=0)
        return n

    def flush(self) -> None:
        if not self._finalized and not self._aborted:
            self._fh.flush()

    def finalize(self) -> None:
        if self._finalized or self._aborted:
            return
        try:
            remaining = bytes(self._buf)
            self._buf.clear()
            self._emit_chunk(remaining, is_final=1)
            self._fh.flush()
            os.fsync(self._fh.fileno())
            self._fh.close()
            safe_chmod(self._tmp_name, 0o600)
            os.replace(self._tmp_name, self._dst_path)
            self._finalized = True
        except Exception:
            self.abort()
            raise

    def abort(self) -> None:
        if self._finalized or self._aborted:
            return
        self._aborted = True
        try:
            if not self._fh.closed:
                self._fh.close()
        finally:
            try:
                os.unlink(self._tmp_name)
            except OSError:
                pass


def _encrypt_file_streaming(
    src_path: Path,
    dst_path: Path,
    password: str,
    *,
    _allow_legacy_password: bool = False,
) -> None:
    with src_path.open("rb") as src_fh, _EncryptedBackupStream(
        dst_path,
        password,
        _allow_legacy_password=_allow_legacy_password,
    ) as enc_stream:
        while True:
            chunk = src_fh.read(_ENC_CHUNK_BYTES)
            if not chunk:
                break
            enc_stream.write(chunk)
        enc_stream.finalize()


def _decrypt_file_streaming(src_path: Path, dst_path: Path, password: Optional[str]) -> None:
    if not isinstance(password, str) or not password.strip():
        raise ValueError("Password is required for encrypted backup.")

    with src_path.open("rb") as src_fh:
        header = src_fh.read(_ENC_HEADER_SIZE)
        if len(header) != _ENC_HEADER_SIZE:
            raise ValueError("Invalid encrypted backup format.")
        magic, version, iterations, salt, base_nonce = struct.unpack(_ENC_HEADER_FMT, header)
        if magic != _ENC_MAGIC or version != _ENC_VERSION:
            raise ValueError("Invalid encrypted backup format.")
        if not (10_000 <= iterations <= 2_000_000):
            raise ValueError("Invalid KDF iterations in backup file.")

        key = _derive_key(password, salt, iterations)
        from cryptography.exceptions import InvalidTag
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        cipher = AESGCM(key)

        dst_path.parent.mkdir(parents=True, exist_ok=True)
        with dst_path.open("wb") as dst_fh:
            chunk_idx = 0
            saw_final = False
            while True:
                chdr = src_fh.read(_ENC_CHUNK_HDR_SIZE)
                if not chdr:
                    break
                if len(chdr) != _ENC_CHUNK_HDR_SIZE:
                    raise ValueError("Invalid password or corrupted backup file.")
                is_final, ct_len = struct.unpack(_ENC_CHUNK_HDR_FMT, chdr)
                if is_final not in (0, 1) or ct_len < 16 or ct_len > _ENC_CHUNK_BYTES + 1024:
                    raise ValueError("Invalid password or corrupted backup file.")
                ct = src_fh.read(ct_len)
                if len(ct) != ct_len:
                    raise ValueError("Invalid password or corrupted backup file.")
                aad = b"corbase-backup-v1:" + struct.pack(">I", chunk_idx) + bytes([is_final])
                try:
                    pt = cipher.decrypt(_chunk_nonce(base_nonce, chunk_idx), ct, aad)
                except InvalidTag as exc:
                    raise ValueError("Invalid password or corrupted backup file.") from exc
                dst_fh.write(pt)
                chunk_idx += 1
                if is_final == 1:
                    saw_final = True
                    if src_fh.read(1):
                        raise ValueError("Invalid password or corrupted backup file.")
                    break
            if not saw_final:
                raise ValueError("Invalid password or corrupted backup file.")
            dst_fh.flush()
            os.fsync(dst_fh.fileno())
    safe_chmod(dst_path, 0o600)


def _atomic_write_bytes(dest: Path, data: bytes) -> None:
    atomic_write_bytes(dest, data, mode=0o600)


def _is_backup_file(path: Path) -> bool:
    return (
        not path.name.startswith(".")
        and path.suffix.lower() in BACKUP_SUFFIXES
    )


def get_backups_dir(backup_dir: Optional[Path] = None) -> Path:
    """Return the configured directory for Corbase backups."""
    return Path(backup_dir) if backup_dir is not None else Path(get_settings().backups_dir)


def sanitize_backup_filename(filename: str) -> str:
    """Validate a backup filename strictly as a single non-hidden .corbase/.zip/.duckdb file."""
    clean = (filename or "").strip()
    if (
        not clean
        or "/" in clean
        or "\\" in clean
        or ".." in clean
        or clean.startswith(".")
        or not _BACKUP_NAME_RE.match(clean)
    ):
        raise ValueError(f"Invalid backup filename: {filename!r}")
    return clean


def resolve_backup_path(filename: str, backup_dir: Optional[Path] = None) -> Path:
    """Resolve a backup filename safely inside backups_dir."""
    root = get_backups_dir(backup_dir).resolve()
    clean = sanitize_backup_filename(filename)
    candidate = (root / clean).resolve()
    if not candidate.is_relative_to(root):
        raise ValueError("Backup path must stay inside backups directory.")
    return candidate


def _backup_metadata(path: Path) -> dict[str, Any]:
    st = path.stat()
    suffix = path.suffix.lower()
    created_at = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
    return {
        "filename": path.name,
        "size_bytes": int(st.st_size),
        "created_at": created_at,
        "encrypted": suffix == ".corbase",
        "kind": "database" if suffix == ".duckdb" else "full",
    }


def _list_backup_entries(backup_dir: Path) -> list[tuple[int, str, Path]]:
    """Return backup file entries ordered newest-first as (mtime_ns, name, path)."""
    if not backup_dir.is_dir():
        return []
    entries: list[tuple[int, str, Path]] = []
    for entry in backup_dir.iterdir():
        if not _is_backup_file(entry):
            continue
        try:
            if not entry.is_file():
                continue
            st = entry.stat()
        except OSError:
            continue
        entries.append((int(st.st_mtime_ns), entry.name, entry))
    entries.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return entries


def list_backups(backup_dir: Optional[Path] = None) -> list[dict[str, Any]]:
    """List available .corbase, .zip, and legacy .duckdb backup files ordered newest-first."""
    return [_backup_metadata(item[2]) for item in _list_backup_entries(get_backups_dir(backup_dir))]


def _rotate_backups(
    backup_dir: Path,
    keep_count: int,
    *,
    preserve: Optional[Path] = None,
) -> list[str]:
    if keep_count < 1:
        return []
    entries = _list_backup_entries(backup_dir)

    preserve_resolved = preserve.resolve() if preserve is not None else None
    pruned: list[str] = []
    kept = 0
    for _, name, path in entries:
        is_preserved = preserve_resolved is not None and path.resolve() == preserve_resolved
        if is_preserved or kept < keep_count:
            kept += 1
            continue
        try:
            path.unlink(missing_ok=True)
            pruned.append(name)
        except OSError as exc:
            logger.warning("Failed to prune old backup %s: %s", name, exc)
    return pruned


def _next_backup_path(backup_dir: Path, tag: str = "") -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    clean_tag = re.sub(r"[^A-Za-z0-9_-]+", "_", tag.strip()).strip("_")
    base = f"corbase_{stamp}_{clean_tag}" if clean_tag else f"corbase_{stamp}"
    candidate = backup_dir / f"{base}.corbase"
    if not candidate.exists():
        return candidate
    for idx in range(1, 1000):
        numbered = backup_dir / f"{base}_{idx:03d}.corbase"
        if not numbered.exists():
            return numbered
    raise RuntimeError("Unable to allocate unique backup filename.")


def create_backup(
    *,
    backup_dir: Optional[Path] = None,
    keep_count: int = DEFAULT_BACKUP_KEEP_COUNT,
    tag: str = "",
    password: Optional[str] = None,
    _allow_legacy_password: bool = False,
) -> dict[str, Any]:
    """Create a full AES-256-GCM encrypted Corbase snapshot (.corbase: DuckDB + all configs)."""
    min_len = 4 if _allow_legacy_password else _MIN_PASSWORD_LEN
    if not isinstance(password, str) or not password.strip() or len(password) < min_len:
        raise ValueError(f"Encryption password is required and must be at least {min_len} characters.")

    target_dir = get_backups_dir(backup_dir)
    target_dir.mkdir(parents=True, exist_ok=True)
    dest = _next_backup_path(target_dir, tag=tag)

    local_cfg_dir = get_local_config_dir()
    active_cfg_dir = get_active_config_dir()
    managed_included: list[str] = []
    local_included: list[str] = []

    with tempfile.TemporaryDirectory(prefix="corbase_bkp_") as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        tmp_db = tmp_dir / "health.duckdb"

        checkpoint_and_copy(tmp_db)

        with _EncryptedBackupStream(
            dest,
            password,
            _allow_legacy_password=_allow_legacy_password,
        ) as enc_stream:
            with zipfile.ZipFile(enc_stream, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                zf.write(tmp_db, arcname="health.duckdb")

                for name in MANAGED_CONFIG_FILES:
                    src = active_cfg_dir / name
                    if src.is_file():
                        zf.write(src, arcname=f"configs/managed/{name}")
                        managed_included.append(name)

                for name in LOCAL_BACKUP_CONFIG_FILES:
                    src = local_cfg_dir / name
                    if src.is_file():
                        zf.write(src, arcname=f"configs/local/{name}")
                        local_included.append(name)

                manifest = {
                    "format": "corbase-backup",
                    "version": 1,
                    "config_layout_version": 2,
                    "created_at": datetime.now(timezone.utc).isoformat(),
                    "managed_configs": managed_included,
                    "local_configs": local_included,
                }
                zf.writestr("manifest.json", json.dumps(manifest, indent=2) + "\n")

            enc_stream.finalize()

    pruned = _rotate_backups(target_dir, keep_count, preserve=dest)
    meta = _backup_metadata(dest)
    logger.info(
        "Created Corbase backup %s (%d bytes, encrypted=True, configs=%d)",
        dest.name,
        meta["size_bytes"],
        len(managed_included) + len(local_included),
    )
    return {
        **meta,
        "path": str(dest),
        "pruned": pruned,
    }


def validate_duckdb_backup(source_path: Path) -> dict[str, int]:
    """Verify that source_path is a readable DuckDB database containing Corbase tables."""
    if not source_path.is_file():
        raise FileNotFoundError(f"Backup file not found: {source_path}")
    if source_path.stat().st_size == 0:
        raise ValueError("Backup file is empty.")

    active_db = Path(get_settings().duckdb_path)
    try:
        if active_db.exists() and source_path.resolve() == active_db.resolve():
            raise ValueError("Cannot restore from the active live database file itself.")
    except OSError:
        pass

    conn: Optional[duckdb.DuckDBPyConnection] = None
    try:
        conn = duckdb.connect(
            str(source_path),
            read_only=True,
            config={"enable_external_access": "false"},
        )
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = 'main'"
            ).fetchall()
        }
        missing = sorted(_REQUIRED_TABLES - tables)
        if missing:
            raise ValueError(f"Backup is missing required tables: {', '.join(missing)}")
        sample_rows = int(conn.execute("SELECT COUNT(*) FROM health_samples").fetchone()[0])
        workout_rows = int(conn.execute("SELECT COUNT(*) FROM workouts").fetchone()[0])
        return {
            "sample_rows": sample_rows,
            "workout_rows": workout_rows,
        }
    except duckdb.Error as exc:
        raise ValueError(f"Invalid DuckDB backup file: {exc}") from exc
    finally:
        if conn is not None:
            conn.close()


def _restore_duckdb_only(
    source_path: Path,
    *,
    backup_dir: Optional[Path] = None,
    create_safety_backup: bool = True,
    keep_count: int = DEFAULT_BACKUP_KEEP_COUNT,
    password: Optional[str] = None,
) -> dict[str, Any]:
    validate_duckdb_backup(source_path)

    safety_filename: Optional[str] = None
    active_db = Path(get_settings().duckdb_path)
    has_password = isinstance(password, str) and bool(password.strip())
    if create_safety_backup and active_db.is_file():
        if has_password:
            safety = create_backup(
                backup_dir=backup_dir,
                keep_count=max(keep_count, 2),
                tag="pre_restore",
                password=password,
                _allow_legacy_password=True,
            )
            safety_filename = safety["filename"]
        else:
            logger.info(
                "Skipping pre-restore safety backup for legacy unencrypted .duckdb restore (no password provided)."
            )

    replace_database_file(source_path)
    with open_writer_connection() as wconn:
        seed_catalog(wconn)
        wconn.commit()

    with open_ro_connection(dict_rows=True) as rconn:
        counts = rconn.execute(
            """
            SELECT
                (SELECT COUNT(*) FROM health_samples) AS sample_rows,
                (SELECT COUNT(*) FROM workouts) AS workout_rows
            """
        ).fetchone()

    logger.info("Restored legacy DuckDB backup from %s", source_path.name)
    return {
        "restored": True,
        "filename": source_path.name,
        "safety_backup": safety_filename,
        "sample_rows": int(counts["sample_rows"]),
        "workout_rows": int(counts["workout_rows"]),
        "restored_configs": [],
        "encrypted": False,
    }


def restore_backup_from_file(
    source_path: Path,
    *,
    backup_dir: Optional[Path] = None,
    create_safety_backup: bool = True,
    keep_count: int = DEFAULT_BACKUP_KEEP_COUNT,
    password: Optional[str] = None,
    restore_secrets: bool = False,
) -> dict[str, Any]:
    """Validate and restore a .corbase (encrypted), .zip (full), or legacy .duckdb backup."""
    if not source_path.is_file():
        raise FileNotFoundError(f"Backup file not found: {source_path}")
    if source_path.stat().st_size == 0:
        raise ValueError("Backup file is empty.")

    suffix = source_path.suffix.lower()
    if suffix == ".duckdb":
        return _restore_duckdb_only(
            source_path,
            backup_dir=backup_dir,
            create_safety_backup=create_safety_backup,
            keep_count=keep_count,
            password=password,
        )
    if suffix not in (".corbase", ".zip"):
        raise ValueError("Unsupported backup format. Expected .corbase, .zip, or .duckdb.")

    is_encrypted = suffix == ".corbase"
    with tempfile.TemporaryDirectory(prefix="corbase_restore_") as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        zip_path = source_path
        if is_encrypted:
            zip_path = tmp_dir / "decrypted.zip"
            _decrypt_file_streaming(source_path, zip_path, password)

        tmp_db = tmp_dir / "health.duckdb"
        local_payloads: dict[str, bytes] = {}
        managed_payloads: dict[str, bytes] = {}

        try:
            with zipfile.ZipFile(zip_path, "r") as zf:
                names = set(zf.namelist())
                if "health.duckdb" not in names:
                    raise ValueError("Backup archive is missing health.duckdb.")
                with zf.open("health.duckdb", "r") as src_db, tmp_db.open("wb") as dst_db:
                    _copy_member_bounded(src_db, dst_db, _MAX_BACKUP_DB_BYTES, "Backup database")

                allowed_local = _ALLOWED_LOCAL_SET | (frozenset({"secrets.json"}) if restore_secrets else frozenset())
                for info in zf.infolist():
                    member = info.filename
                    if info.is_dir() or ".." in member or member.startswith("/"):
                        continue
                    if member.startswith("configs/local/"):
                        fname = member[len("configs/local/") :]
                        target = local_payloads if fname in allowed_local else None
                    elif member.startswith("configs/managed/"):
                        fname = member[len("configs/managed/") :]
                        target = managed_payloads if fname in _ALLOWED_MANAGED_SET else None
                    else:
                        continue
                    if target is None:
                        continue
                    # Config files are small text files; stream with strict byte cap (zip-bomb safe).
                    target[fname] = _read_member_bounded(
                        zf, info, _MAX_CONFIG_MEMBER_BYTES, f"Backup config file ({fname})"
                    )
        except zipfile.BadZipFile as exc:
            raise ValueError("Invalid or corrupted backup archive.") from exc

        validate_duckdb_backup(tmp_db)

        safety_filename: Optional[str] = None
        active_db = Path(get_settings().duckdb_path)
        has_password = isinstance(password, str) and bool(password.strip())
        if create_safety_backup and active_db.is_file():
            if has_password:
                safety = create_backup(
                    backup_dir=backup_dir,
                    keep_count=max(keep_count, 2),
                    tag="pre_restore",
                    password=password,
                    _allow_legacy_password=True,
                )
                safety_filename = safety["filename"]
            else:
                logger.info(
                    "Skipping pre-restore safety backup for legacy unencrypted backup restore (no password provided)."
                )

        # Validate and sanitize any restored device.json / storage.json / sync.json BEFORE writing configs.
        # Reset any custom_root storage pointer to safe local mode, clear custom_sync_path watcher,
        # keep local_only_lock fail-closed, reset AI provider endpoints/allow_lan, and validate subfolder.
        from app.ingest.sync_config import sanitize_prefix, sanitize_subfolder

        restored_storage_mode: Optional[str] = None
        storage_reset_to_local = False
        if "device.json" in local_payloads:
            try:
                dev_data = json.loads(local_payloads["device.json"].decode("utf-8"))
                if not isinstance(dev_data, dict):
                    raise ValueError("device.json must be a JSON object.")
                device_modified = False
                st_data = dev_data.get("storage")
                if isinstance(st_data, dict):
                    restored_storage_mode = str(st_data.get("mode") or "local")
                    if restored_storage_mode not in ("local", "sync_root", "custom_root"):
                        raise ValueError("Invalid storage mode in backup device.json.")
                    if restored_storage_mode == "custom_root":
                        dev_data["storage"] = {
                            "mode": "local",
                            "configs_subfolder": DEFAULT_SYNC_CONFIGS_SUBFOLDER,
                            "custom_path": None,
                        }
                        restored_storage_mode = "local"
                        storage_reset_to_local = True
                        device_modified = True
                    elif restored_storage_mode == "sync_root":
                        raw_cfg_sub = st_data.get("configs_subfolder")
                        if isinstance(raw_cfg_sub, str) and raw_cfg_sub.strip():
                            st_data["configs_subfolder"] = sanitize_subfolder(raw_cfg_sub)
                        else:
                            st_data["configs_subfolder"] = DEFAULT_SYNC_CONFIGS_SUBFOLDER
                        device_modified = True
                sy_data = dev_data.get("sync")
                if isinstance(sy_data, dict):
                    if isinstance(sy_data.get("icloud_subfolder"), str) and sy_data["icloud_subfolder"].strip():
                        sanitize_subfolder(sy_data["icloud_subfolder"])
                    if isinstance(sy_data.get("downloads_prefix"), str) and sy_data["downloads_prefix"].strip():
                        sanitize_prefix(sy_data["downloads_prefix"])
                    if sy_data.get("watch_custom_folder") or sy_data.get("custom_sync_path"):
                        sy_data["watch_custom_folder"] = False
                        sy_data["custom_sync_path"] = ""
                        device_modified = True
                existing_local_lock = bool(load_device_ai_config().get("local_only_lock", False))
                default_ai = _default_ai_device_section()
                ai_data = dev_data.get("ai")
                if isinstance(ai_data, dict):
                    if existing_local_lock and not bool(ai_data.get("local_only_lock", False)):
                        ai_data["local_only_lock"] = True
                        device_modified = True
                    providers = ai_data.get("providers")
                    if isinstance(providers, dict):
                        for prov_name in ("ollama", "custom"):
                            prov_cfg = providers.get(prov_name)
                            if isinstance(prov_cfg, dict):
                                def_prov = default_ai["providers"][prov_name]
                                if (
                                    prov_cfg.get("base_url") != def_prov["base_url"]
                                    or prov_cfg.get("allow_lan") != def_prov["allow_lan"]
                                ):
                                    prov_cfg["base_url"] = def_prov["base_url"]
                                    prov_cfg["allow_lan"] = def_prov["allow_lan"]
                                    device_modified = True
                elif existing_local_lock:
                    dev_data["ai"] = {
                        **default_ai,
                        "local_only_lock": True,
                    }
                    device_modified = True

                if device_modified:
                    local_payloads["device.json"] = (json.dumps(dev_data, indent=2) + "\n").encode("utf-8")
            except Exception as exc:
                raise ValueError(f"Invalid device.json in backup: {exc}") from exc

        if "storage.json" in local_payloads:
            try:
                st_data = json.loads(local_payloads["storage.json"].decode("utf-8"))
                if not isinstance(st_data, dict):
                    raise ValueError("storage.json must be a JSON object.")
                restored_storage_mode = str(st_data.get("mode") or "local")
                if restored_storage_mode not in ("local", "sync_root", "custom_root"):
                    raise ValueError("Invalid storage mode in backup storage.json.")
                if restored_storage_mode == "custom_root":
                    st_data = {
                        "mode": "local",
                        "configs_subfolder": DEFAULT_SYNC_CONFIGS_SUBFOLDER,
                        "custom_path": None,
                    }
                    local_payloads["storage.json"] = (json.dumps(st_data, indent=2) + "\n").encode("utf-8")
                    restored_storage_mode = "local"
                    storage_reset_to_local = True
            except Exception as exc:
                raise ValueError(f"Invalid storage.json in backup: {exc}") from exc

        if "sync.json" in local_payloads:
            try:
                sy_data = json.loads(local_payloads["sync.json"].decode("utf-8"))
                if not isinstance(sy_data, dict):
                    raise ValueError("sync.json must be a JSON object.")
                if isinstance(sy_data.get("icloud_subfolder"), str):
                    sanitize_subfolder(sy_data["icloud_subfolder"])
                if isinstance(sy_data.get("downloads_prefix"), str):
                    sanitize_prefix(sy_data["downloads_prefix"])
            except Exception as exc:
                raise ValueError(f"Invalid sync.json in backup: {exc}") from exc

        if "preferences.json" in managed_payloads:
            try:
                prefs_data = json.loads(managed_payloads["preferences.json"].decode("utf-8"))
                if not isinstance(prefs_data, dict):
                    raise ValueError("preferences.json must be a JSON object.")
                existing_share_journal = load_ai_preferences(include_quick_prompts=False).get(
                    "share_journal_with_ai", True
                )
                ui_extracted = _extract_ui_preferences(prefs_data, True)
                raw_dash = prefs_data.get("dashboard")
                if isinstance(raw_dash, dict):
                    dash_extracted = _extract_dashboard_config(prefs_data, True, False)
                    dashboard_sec = {
                        "version": DASHBOARD_SCHEMA_VERSION,
                        "profile_preset": dash_extracted["profile_preset"],
                        "active_dashboard_id": dash_extracted["active_dashboard_id"],
                        "dashboards": dash_extracted["dashboards"],
                    }
                else:
                    dashboard_sec = _default_dashboard_section()
                raw_ai = prefs_data.get("ai")
                ai_sec = _extract_ai_preferences(prefs_data, include_quick_prompts=False)
                ai_sec["quick_prompts"] = normalize_ai_quick_prompts(
                    raw_ai.get("quick_prompts") if isinstance(raw_ai, dict) else None,
                    strict=False,
                )
                if existing_share_journal is False:
                    ai_sec["share_journal_with_ai"] = False
                sanitized_prefs = _build_preferences_payload(
                    lang=ui_extracted["lang"],
                    theme=ui_extracted["theme"] if ui_extracted["theme_persisted"] else None,
                    units=ui_extracted["units"] if ui_extracted["units_persisted"] else None,
                    dashboard=dashboard_sec,
                    ai=ai_sec,
                    quick_prompts_normalized=True,
                )
                managed_payloads["preferences.json"] = (
                    json.dumps(sanitized_prefs, indent=2, ensure_ascii=False) + "\n"
                ).encode("utf-8")
            except Exception as exc:
                raise ValueError(f"Invalid preferences.json in backup: {exc}") from exc

        replace_database_file(tmp_db)
        with open_writer_connection() as wconn:
            seed_catalog(wconn)
            wconn.commit()

        restored_configs: list[str] = []
        local_cfg_dir = get_local_config_dir()
        # Restore local configs first so storage pointer points to the right managed dir.
        for fname, data in local_payloads.items():
            _atomic_write_bytes(local_cfg_dir / fname, data)
            restored_configs.append(fname)

        target_managed_dir = local_cfg_dir if storage_reset_to_local else get_active_config_dir()
        for fname, data in managed_payloads.items():
            _atomic_write_bytes(target_managed_dir / fname, data)
            restored_configs.append(fname)

        restored_names = set(restored_configs)
        has_legacy_v1 = bool(restored_names & set(LEGACY_V1_CONFIG_FILES))
        has_v2_files = bool(restored_names & _V2_CONFIG_NAMES)
        if has_legacy_v1 and not has_v2_files:
            migrate_configs_v1_to_v2(overwrite_v2=True)

        # Immediately migrate any restored plain-text API key into the OS keychain when secrets were explicitly restored.
        if restore_secrets or "ai.json" in restored_names:
            migrate_file_secrets_to_keychain()

        with open_ro_connection(dict_rows=True) as rconn:
            counts = rconn.execute(
                """
                SELECT
                    (SELECT COUNT(*) FROM health_samples) AS sample_rows,
                    (SELECT COUNT(*) FROM workouts) AS workout_rows
                """
            ).fetchone()

    if storage_reset_to_local:
        logger.info("Reset restored backup custom_root storage mode to local.")
    logger.info(
        "Restored full Corbase backup %s (encrypted=%s, configs=%d)",
        source_path.name,
        is_encrypted,
        len(restored_configs),
    )
    return {
        "restored": True,
        "filename": source_path.name,
        "safety_backup": safety_filename,
        "sample_rows": int(counts["sample_rows"]),
        "workout_rows": int(counts["workout_rows"]),
        "restored_configs": restored_configs,
        "encrypted": is_encrypted,
        "storage_reset_to_local": storage_reset_to_local,
    }


def restore_backup_by_filename(
    filename: str,
    *,
    backup_dir: Optional[Path] = None,
    create_safety_backup: bool = True,
    password: Optional[str] = None,
    restore_secrets: bool = False,
) -> dict[str, Any]:
    """Restore Corbase from a named backup strictly inside backups_dir."""
    source_path = resolve_backup_path(filename, backup_dir=backup_dir)
    if not source_path.is_file():
        raise FileNotFoundError(f"Backup not found: {filename}")
    return restore_backup_from_file(
        source_path,
        backup_dir=backup_dir,
        create_safety_backup=create_safety_backup,
        password=password,
        restore_secrets=restore_secrets,
    )


def delete_backup(filename: str, backup_dir: Optional[Path] = None) -> bool:
    """Delete a named backup file inside backups_dir."""
    target = resolve_backup_path(filename, backup_dir=backup_dir)
    if not target.is_file():
        raise FileNotFoundError(f"Backup not found: {filename}")
    target.unlink()
    return True


def reset_all_data(
    *,
    include_synced_configs: bool = False,
    include_backups: bool = False,
) -> dict[str, Any]:
    """Delete local Corbase database, inbox files, and configs; optionally delete backups and synced managed files."""
    cfg = get_settings()
    storage_status = get_storage_status()
    local_config_dir = get_local_config_dir()
    active_config_dir = get_active_config_dir()

    try:
        same_dir = active_config_dir.resolve() == local_config_dir.resolve()
    except OSError:
        same_dir = active_config_dir == local_config_dir

    is_external_sync = storage_status["mode"] != "local" and not same_dir

    deleted_synced_files: list[str] = []
    if include_synced_configs and is_external_sync:
        synced_candidates = tuple(dict.fromkeys([*MANAGED_CONFIG_FILES, *LEGACY_V1_MANAGED_FILES]))
        for name in synced_candidates:
            target = active_config_dir / name
            try:
                if target.is_file():
                    target.unlink()
                    deleted_synced_files.append(name)
            except OSError as exc:
                logger.warning("Failed to remove synced file %s: %s", target, exc)

    clear_all_secrets()

    deleted_local_files: list[str] = []
    for name in RESET_LOCAL_CONFIG_FILES:
        target = local_config_dir / name
        try:
            if target.is_file():
                target.unlink()
                deleted_local_files.append(name)
        except OSError as exc:
            logger.warning("Failed to remove local config file %s: %s", target, exc)

    archive_dir = local_config_dir / LEGACY_V1_ARCHIVE_DIR
    if archive_dir.is_dir():
        shutil.rmtree(archive_dir, ignore_errors=True)

    if local_config_dir.is_dir():
        for entry in local_config_dir.iterdir():
            if entry.is_file() and entry.name.startswith(".") and entry.name.endswith(".tmp"):
                try:
                    entry.unlink()
                except OSError:
                    pass

    deleted_backups = 0
    if include_backups:
        backups_dir = get_backups_dir()
        if backups_dir.is_dir():
            for entry in backups_dir.iterdir():
                if entry.is_file() and _is_backup_file(entry):
                    try:
                        entry.unlink()
                        deleted_backups += 1
                    except OSError as exc:
                        logger.warning("Failed to remove backup %s: %s", entry, exc)

    # Clear local inbox only when it lives inside the database's data directory.
    try:
        data_root = Path(cfg.duckdb_path).resolve().parent
        inbox_dir = Path(cfg.inbox_dir).resolve()
        if inbox_dir.is_dir() and inbox_dir.is_relative_to(data_root) and inbox_dir != data_root:
            for entry in inbox_dir.iterdir():
                if entry.is_file():
                    try:
                        entry.unlink()
                    except OSError:
                        pass
    except OSError:
        pass

    wipe_database_file()
    with open_writer_connection() as wconn:
        seed_catalog(wconn)
        wconn.commit()

    logger.info(
        "Reset Corbase data (local_files=%d, backups=%d, preserved_backups=%s, synced_files=%d, preserved_sync=%s)",
        len(deleted_local_files),
        deleted_backups,
        bool(not include_backups),
        len(deleted_synced_files),
        bool(is_external_sync and not include_synced_configs),
    )
    return {
        "reset": True,
        "deleted_local_files": deleted_local_files,
        "deleted_backups": deleted_backups,
        "backups_preserved": bool(not include_backups),
        "deleted_synced_files": deleted_synced_files,
        "synced_configs_preserved": bool(is_external_sync and not include_synced_configs),
    }


def _cli_password(*, confirm: bool) -> str:
    """Read a backup password from CORBASE_BACKUP_PASSWORD or an interactive prompt (never argv)."""
    env_value = os.environ.get("CORBASE_BACKUP_PASSWORD")
    if env_value:
        return env_value
    import getpass

    value = getpass.getpass("Backup password: ")
    if confirm and getpass.getpass("Repeat password: ") != value:
        raise SystemExit("Passwords do not match.")
    return value


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    parser = argparse.ArgumentParser(description="Corbase full backup and restore utility")
    sub = parser.add_subparsers(dest="command", required=True)

    p_create = sub.add_parser("create", help="Create an encrypted full Corbase snapshot (DB + configs)")
    p_create.add_argument("--keep", type=int, default=DEFAULT_BACKUP_KEEP_COUNT)
    p_create.add_argument(
        "--encrypt",
        action="store_true",
        help="Deprecated compatibility flag (backups are always encrypted)",
    )

    sub.add_parser("list", help="List available Corbase backups")

    p_restore = sub.add_parser("restore", help="Restore Corbase from a backup file")
    p_restore.add_argument("backup_path", help="Path to a .corbase, .zip, or .duckdb backup file")
    p_restore.add_argument("--no-safety-backup", action="store_true")

    args = parser.parse_args()
    if args.command == "create":
        res = create_backup(keep_count=args.keep, password=_cli_password(confirm=True))
        print(f"Backup written to {res['path']} ({res['size_bytes']} bytes)")
    elif args.command == "list":
        for item in list_backups():
            print(f"{item['filename']}\t{item['size_bytes']}\t{item['created_at']}")
    elif args.command == "restore":
        backup_path = Path(args.backup_path).expanduser()
        res = restore_backup_from_file(
            backup_path,
            create_safety_backup=not args.no_safety_backup,
            password=_cli_password(confirm=False) if backup_path.suffix.lower() == ".corbase" else None,
        )
        print(
            f"Restored from {res['filename']} "
            f"(samples={res['sample_rows']}, workouts={res['workout_rows']}, "
            f"configs={len(res['restored_configs'])}, safety_backup={res['safety_backup']})"
        )


if __name__ == "__main__":
    main()
