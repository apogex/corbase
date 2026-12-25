"""Cross-platform OS Trash helper (macOS NSFileManager + Linux FreeDesktop XDG Trash).

Uses Python standard library only so no extra runtime or PyInstaller dependencies
are required. Never silently falls back to permanent ``Path.unlink()``.
"""

from __future__ import annotations

import ctypes
import ctypes.util
import functools
import logging
import os
import shutil
import sys
from datetime import datetime
from pathlib import Path
from typing import NamedTuple, Optional
from urllib.parse import quote

logger = logging.getLogger(__name__)


def _abs_no_follow(path: Path) -> Path:
    """Return an absolute path without resolving the final component if it is a symlink."""
    return path.parent.resolve(strict=False) / path.name


def _unique_candidate(directory: Path, name: str) -> Path:
    """Return a non-colliding path inside ``directory`` matching Finder-style numbering."""
    candidate = directory / name
    if not os.path.lexists(candidate):
        return candidate
    p = Path(name)
    stem = p.stem if p.suffix else name
    suffix = p.suffix
    for idx in range(2, 10_000):
        numbered = directory / f"{stem} {idx}{suffix}"
        if not os.path.lexists(numbered):
            return numbered
    raise RuntimeError(f"Unable to allocate unique Trash filename for {name!r}")


class _MacOSObjCBindings(NamedTuple):
    objc: ctypes.CDLL
    foundation: ctypes.CDLL
    fn_id: ctypes._CFuncPtr
    fn_id_cstr: ctypes._CFuncPtr
    fn_id_id: ctypes._CFuncPtr
    fn_trash: ctypes._CFuncPtr
    fn_cstr: ctypes._CFuncPtr
    cls_pool: int
    cls_str: int
    cls_url: int
    cls_fm: int
    sel_alloc: int
    sel_init: int
    sel_drain: int
    sel_str_utf8: int
    sel_file_url: int
    sel_default_fm: int
    sel_trash: int
    sel_path: int
    sel_utf8: int
    sel_localized_desc: int


@functools.lru_cache(maxsize=1)
def _get_macos_objc_bindings() -> _MacOSObjCBindings:
    """Load and cache libobjc/Foundation classes, selectors, and ABI-safe msgSend wrappers."""
    objc_path = ctypes.util.find_library("objc") or "/usr/lib/libobjc.A.dylib"
    foundation_path = (
        ctypes.util.find_library("Foundation")
        or "/System/Library/Frameworks/Foundation.framework/Foundation"
    )
    objc = ctypes.CDLL(objc_path)
    foundation = ctypes.CDLL(foundation_path)

    objc.objc_getClass.restype = ctypes.c_void_p
    objc.objc_getClass.argtypes = [ctypes.c_char_p]

    objc.sel_registerName.restype = ctypes.c_void_p
    objc.sel_registerName.argtypes = [ctypes.c_char_p]

    msg_send_addr = ctypes.cast(objc.objc_msgSend, ctypes.c_void_p).value
    if not msg_send_addr:
        raise RuntimeError("objc_msgSend symbol not found")

    fn_id = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)(msg_send_addr)
    fn_id_cstr = ctypes.CFUNCTYPE(
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_char_p
    )(msg_send_addr)
    fn_id_id = ctypes.CFUNCTYPE(
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p
    )(msg_send_addr)
    fn_trash = ctypes.CFUNCTYPE(
        ctypes.c_bool,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
    )(msg_send_addr)
    fn_cstr = ctypes.CFUNCTYPE(ctypes.c_char_p, ctypes.c_void_p, ctypes.c_void_p)(msg_send_addr)

    cls_pool = objc.objc_getClass(b"NSAutoreleasePool")
    cls_str = objc.objc_getClass(b"NSString")
    cls_url = objc.objc_getClass(b"NSURL")
    cls_fm = objc.objc_getClass(b"NSFileManager")
    if not (cls_pool and cls_str and cls_url and cls_fm):
        raise RuntimeError("Required Foundation classes unavailable")

    return _MacOSObjCBindings(
        objc=objc,
        foundation=foundation,
        fn_id=fn_id,
        fn_id_cstr=fn_id_cstr,
        fn_id_id=fn_id_id,
        fn_trash=fn_trash,
        fn_cstr=fn_cstr,
        cls_pool=cls_pool,
        cls_str=cls_str,
        cls_url=cls_url,
        cls_fm=cls_fm,
        sel_alloc=objc.sel_registerName(b"alloc"),
        sel_init=objc.sel_registerName(b"init"),
        sel_drain=objc.sel_registerName(b"drain"),
        sel_str_utf8=objc.sel_registerName(b"stringWithUTF8String:"),
        sel_file_url=objc.sel_registerName(b"fileURLWithPath:"),
        sel_default_fm=objc.sel_registerName(b"defaultManager"),
        sel_trash=objc.sel_registerName(b"trashItemAtURL:resultingItemURL:error:"),
        sel_path=objc.sel_registerName(b"path"),
        sel_utf8=objc.sel_registerName(b"UTF8String"),
        sel_localized_desc=objc.sel_registerName(b"localizedDescription"),
    )


def _trash_macos_objc(path: Path) -> Path:
    """Move ``path`` to Trash using NSFileManager.trashItemAtURL:resultingItemURL:error:.

    Uses explicit ctypes.CFUNCTYPE signatures for every objc_msgSend call so the
    calling convention is strictly ABI-safe on both arm64 (Apple Silicon) and x86_64.
    """
    b = _get_macos_objc_bindings()
    pool = b.fn_id(b.fn_id(b.cls_pool, b.sel_alloc), b.sel_init)
    try:
        abs_str = str(_abs_no_follow(path))
        ns_path = b.fn_id_cstr(b.cls_str, b.sel_str_utf8, abs_str.encode("utf-8"))
        ns_url = b.fn_id_id(b.cls_url, b.sel_file_url, ns_path)
        fm = b.fn_id(b.cls_fm, b.sel_default_fm)
        if not (ns_path and ns_url and fm):
            raise RuntimeError("Failed to initialize Foundation objects for Trash operation")

        resulting_url = ctypes.c_void_p(None)
        ns_error = ctypes.c_void_p(None)
        ok = b.fn_trash(fm, b.sel_trash, ns_url, ctypes.byref(resulting_url), ctypes.byref(ns_error))
        if not ok:
            detail = "unknown NSFileManager error"
            if ns_error.value:
                ns_desc = b.fn_id(ns_error.value, b.sel_localized_desc)
                if ns_desc:
                    raw_desc = b.fn_cstr(ns_desc, b.sel_utf8)
                    if raw_desc:
                        detail = raw_desc.decode("utf-8", errors="replace")
            raise OSError(f"NSFileManager trashItemAtURL failed: {detail}")

        if resulting_url.value:
            ns_res_path = b.fn_id(resulting_url.value, b.sel_path)
            if ns_res_path:
                raw_path = b.fn_cstr(ns_res_path, b.sel_utf8)
                if raw_path:
                    return Path(raw_path.decode("utf-8", errors="replace"))
        return Path.home() / ".Trash" / path.name
    finally:
        if pool:
            b.fn_id(pool, b.sel_drain)


def _trash_macos_fallback(path: Path) -> Path:
    """Fallback move into ``~/.Trash`` if NSFileManager is unavailable."""
    trash_dir = Path.home() / ".Trash"
    trash_dir.mkdir(parents=True, exist_ok=True)
    for _ in range(100):
        dest = _unique_candidate(trash_dir, path.name)
        if os.path.lexists(dest):
            continue
        try:
            if path.is_symlink() or not path.is_file():
                shutil.move(str(path), str(dest))
                return dest
            if os.link in os.supports_follow_symlinks:
                os.link(str(path), str(dest), follow_symlinks=False)
            else:
                os.link(str(path), str(dest))
        except FileExistsError:
            continue
        except OSError:
            if os.path.lexists(dest):
                continue
            try:
                shutil.move(str(path), str(dest))
            except FileExistsError:
                continue
            return dest
        try:
            os.unlink(str(path))
        except OSError:
            try:
                os.unlink(str(dest))
            except OSError:
                pass
            raise
        return dest
    raise RuntimeError(f"Unable to allocate unique Trash filename for {path.name!r}")


def _trash_linux_xdg(path: Path, data_home: Optional[Path] = None) -> Path:
    """Move ``path`` to the FreeDesktop XDG Trash directory (spec v1.0)."""
    if data_home is None:
        env_xdg = os.environ.get("XDG_DATA_HOME", "").strip()
        data_home = Path(env_xdg) if env_xdg else Path.home() / ".local" / "share"

    trash_root = data_home / "Trash"
    files_dir = trash_root / "files"
    info_dir = trash_root / "info"
    files_dir.mkdir(parents=True, exist_ok=True)
    info_dir.mkdir(parents=True, exist_ok=True)
    for d in (trash_root, files_dir, info_dir):
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass

    abs_path = str(_abs_no_follow(path))
    encoded_path = quote(abs_path, safe="/")
    deletion_date = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    info_bytes = (
        "[Trash Info]\n"
        f"Path={encoded_path}\n"
        f"DeletionDate={deletion_date}\n"
    ).encode("utf-8")

    # Atomically claim a unique .trashinfo filename before moving the file.
    base_name = path.name
    p = Path(base_name)
    stem = p.stem if p.suffix else base_name
    suffix = p.suffix

    trash_name: Optional[str] = None
    info_path: Optional[Path] = None
    dest_path: Optional[Path] = None
    for idx in range(1, 10_000):
        candidate_name = base_name if idx == 1 else f"{stem} {idx}{suffix}"
        cand_info = info_dir / f"{candidate_name}.trashinfo"
        cand_dest = files_dir / candidate_name
        if os.path.lexists(cand_dest):
            continue
        try:
            fd = os.open(str(cand_info), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            continue
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(info_bytes)
        except Exception:
            try:
                cand_info.unlink(missing_ok=True)
            except OSError:
                pass
            raise
        trash_name = candidate_name
        info_path = cand_info
        dest_path = cand_dest
        break

    if trash_name is None or info_path is None or dest_path is None:
        raise RuntimeError(f"Unable to allocate unique XDG Trash entry for {base_name!r}")

    try:
        shutil.move(str(path), str(dest_path))
    except Exception:
        try:
            info_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise
    return dest_path


def move_to_trash(path: Path) -> Optional[Path]:
    """Move ``path`` to the OS Trash and return the trashed location (or ``None`` if absent)."""
    target = Path(path)
    if not os.path.lexists(target):
        return None

    if sys.platform == "darwin":
        try:
            return _trash_macos_objc(target)
        except OSError as exc:
            logger.warning(
                "NSFileManager Trash raised OSError for %s (%s); falling back to ~/.Trash",
                target.name,
                exc,
            )
            return _trash_macos_fallback(target)
        except Exception as exc:
            logger.warning(
                "NSFileManager Trash unavailable for %s (%s); falling back to ~/.Trash",
                target.name,
                exc,
            )
            return _trash_macos_fallback(target)

    if sys.platform.startswith("linux"):
        return _trash_linux_xdg(target)

    raise OSError(f"Moving files to Trash is not supported on platform {sys.platform!r}")
