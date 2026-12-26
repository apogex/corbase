"""Cross-platform OS Keychain adapter using only stdlib (macOS Security.framework / Linux secret-tool).

No third-party dependencies are required, and native libraries are loaded lazily so cold-start
imports stay lean (INFRA-14).
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
from typing import Any, Literal, Optional

logger = logging.getLogger(__name__)

KEYCHAIN_SERVICE = "app.corbase.secrets"
GEMINI_API_KEY_ACCOUNT = "gemini_api_key"
_DISABLE_ENV = "CORBASE_DISABLE_KEYCHAIN"

_ERR_SEC_SUCCESS = 0
_ERR_SEC_ITEM_NOT_FOUND = -25300

_mac_libs: Optional[tuple[Any, Any]] = None


class KeychainUnavailableError(RuntimeError):
    """Raised when the platform OS keyring is disabled, missing, or inaccessible."""


def is_keychain_disabled() -> bool:
    """Return True when OS keychain access is explicitly disabled via environment variable."""
    return os.environ.get(_DISABLE_ENV, "").strip().lower() in ("1", "true", "yes", "on")


def get_keychain_backend_name() -> Literal["macos_keychain", "libsecret", "none"]:
    """Report which OS keychain backend is available on the current environment."""
    if is_keychain_disabled():
        return "none"
    if sys.platform == "darwin":
        return "macos_keychain"
    if sys.platform.startswith("linux"):
        if shutil.which("secret-tool") and os.environ.get("DBUS_SESSION_BUS_ADDRESS"):
            return "libsecret"
    return "none"


def _load_macos_libs() -> tuple[Any, Any]:
    global _mac_libs
    if _mac_libs is not None:
        return _mac_libs

    import ctypes
    import ctypes.util

    sec_path = ctypes.util.find_library("Security") or "/System/Library/Frameworks/Security.framework/Security"
    cf_path = (
        ctypes.util.find_library("CoreFoundation")
        or "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation"
    )
    try:
        sec = ctypes.CDLL(sec_path)
        cf = ctypes.CDLL(cf_path)
    except OSError as exc:
        raise KeychainUnavailableError(f"Failed to load macOS Security/CoreFoundation: {exc}") from exc

    c_void_p = ctypes.c_void_p
    c_uint32 = ctypes.c_uint32
    c_int32 = ctypes.c_int32
    c_char_p = ctypes.c_char_p

    # OSStatus SecKeychainFindGenericPassword(
    #   CFTypeRef keychainOrArray, UInt32 serviceNameLength, const char *serviceName,
    #   UInt32 accountNameLength, const char *accountName,
    #   UInt32 *passwordLength, void **passwordData, SecKeychainItemRef *itemRef)
    sec.SecKeychainFindGenericPassword.argtypes = [
        c_void_p,
        c_uint32,
        c_char_p,
        c_uint32,
        c_char_p,
        ctypes.POINTER(c_uint32),
        ctypes.POINTER(c_void_p),
        ctypes.POINTER(c_void_p),
    ]
    sec.SecKeychainFindGenericPassword.restype = c_int32

    # OSStatus SecKeychainAddGenericPassword(
    #   SecKeychainRef keychain, UInt32 serviceNameLength, const char *serviceName,
    #   UInt32 accountNameLength, const char *accountName,
    #   UInt32 passwordLength, const void *passwordData, SecKeychainItemRef *itemRef)
    sec.SecKeychainAddGenericPassword.argtypes = [
        c_void_p,
        c_uint32,
        c_char_p,
        c_uint32,
        c_char_p,
        c_uint32,
        c_void_p,
        ctypes.POINTER(c_void_p),
    ]
    sec.SecKeychainAddGenericPassword.restype = c_int32

    # OSStatus SecKeychainItemModifyAttributesAndData(
    #   SecKeychainItemRef itemRef, const SecKeychainAttributeList *attrList,
    #   UInt32 length, const void *data)
    sec.SecKeychainItemModifyAttributesAndData.argtypes = [
        c_void_p,
        c_void_p,
        c_uint32,
        c_void_p,
    ]
    sec.SecKeychainItemModifyAttributesAndData.restype = c_int32

    # OSStatus SecKeychainItemDelete(SecKeychainItemRef itemRef)
    sec.SecKeychainItemDelete.argtypes = [c_void_p]
    sec.SecKeychainItemDelete.restype = c_int32

    # OSStatus SecKeychainItemFreeContent(SecKeychainAttributeList *attrList, void *data)
    sec.SecKeychainItemFreeContent.argtypes = [c_void_p, c_void_p]
    sec.SecKeychainItemFreeContent.restype = c_int32

    # void CFRelease(CFTypeRef cf)
    cf.CFRelease.argtypes = [c_void_p]
    cf.CFRelease.restype = None

    _mac_libs = (sec, cf)
    return _mac_libs


def _mac_get_secret(service: str, account: str) -> Optional[str]:
    import ctypes

    sec, cf = _load_macos_libs()
    svc_b = service.encode("utf-8")
    acc_b = account.encode("utf-8")
    pwd_len = ctypes.c_uint32(0)
    pwd_ptr = ctypes.c_void_p()
    item_ref = ctypes.c_void_p()

    status = sec.SecKeychainFindGenericPassword(
        None,
        len(svc_b),
        svc_b,
        len(acc_b),
        acc_b,
        ctypes.byref(pwd_len),
        ctypes.byref(pwd_ptr),
        ctypes.byref(item_ref),
    )
    try:
        if status == _ERR_SEC_ITEM_NOT_FOUND:
            return None
        if status != _ERR_SEC_SUCCESS:
            raise KeychainUnavailableError(f"macOS Keychain lookup failed (OSStatus={status}).")
        if not pwd_ptr.value or pwd_len.value == 0:
            return ""
        raw = ctypes.string_at(pwd_ptr.value, pwd_len.value)
        return raw.decode("utf-8")
    finally:
        if pwd_ptr.value:
            sec.SecKeychainItemFreeContent(None, pwd_ptr)
        if item_ref.value:
            cf.CFRelease(item_ref)


def _mac_set_secret(service: str, account: str, value: str) -> None:
    import ctypes

    sec, cf = _load_macos_libs()
    svc_b = service.encode("utf-8")
    acc_b = account.encode("utf-8")
    val_b = value.encode("utf-8")
    item_ref = ctypes.c_void_p()

    find_status = sec.SecKeychainFindGenericPassword(
        None,
        len(svc_b),
        svc_b,
        len(acc_b),
        acc_b,
        None,
        None,
        ctypes.byref(item_ref),
    )
    try:
        if find_status == _ERR_SEC_SUCCESS and item_ref.value:
            mod_status = sec.SecKeychainItemModifyAttributesAndData(
                item_ref,
                None,
                len(val_b),
                val_b,
            )
            if mod_status != _ERR_SEC_SUCCESS:
                raise KeychainUnavailableError(
                    f"macOS Keychain update failed (OSStatus={mod_status})."
                )
        elif find_status == _ERR_SEC_ITEM_NOT_FOUND:
            add_status = sec.SecKeychainAddGenericPassword(
                None,
                len(svc_b),
                svc_b,
                len(acc_b),
                acc_b,
                len(val_b),
                val_b,
                None,
            )
            if add_status != _ERR_SEC_SUCCESS:
                raise KeychainUnavailableError(
                    f"macOS Keychain add failed (OSStatus={add_status})."
                )
        else:
            raise KeychainUnavailableError(
                f"macOS Keychain access failed (OSStatus={find_status})."
            )
    finally:
        if item_ref.value:
            cf.CFRelease(item_ref)


def _mac_delete_secret(service: str, account: str) -> None:
    import ctypes

    sec, cf = _load_macos_libs()
    svc_b = service.encode("utf-8")
    acc_b = account.encode("utf-8")
    item_ref = ctypes.c_void_p()

    find_status = sec.SecKeychainFindGenericPassword(
        None,
        len(svc_b),
        svc_b,
        len(acc_b),
        acc_b,
        None,
        None,
        ctypes.byref(item_ref),
    )
    try:
        if find_status == _ERR_SEC_ITEM_NOT_FOUND:
            return
        if find_status != _ERR_SEC_SUCCESS:
            raise KeychainUnavailableError(
                f"macOS Keychain delete lookup failed (OSStatus={find_status})."
            )
        if item_ref.value:
            del_status = sec.SecKeychainItemDelete(item_ref)
            if del_status != _ERR_SEC_SUCCESS:
                raise KeychainUnavailableError(
                    f"macOS Keychain delete failed (OSStatus={del_status})."
                )
    finally:
        if item_ref.value:
            cf.CFRelease(item_ref)


def _require_secret_tool() -> str:
    tool = shutil.which("secret-tool")
    if not tool:
        raise KeychainUnavailableError("secret-tool is not installed.")
    if not os.environ.get("DBUS_SESSION_BUS_ADDRESS"):
        raise KeychainUnavailableError("DBUS_SESSION_BUS_ADDRESS is not set.")
    return tool


def _linux_get_secret(service: str, account: str) -> Optional[str]:
    tool = _require_secret_tool()
    try:
        proc = subprocess.run(
            [tool, "lookup", "service", service, "account", account],
            capture_output=True,
            timeout=3,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise KeychainUnavailableError(f"secret-tool lookup failed: {exc}") from exc

    if proc.returncode == 0:
        return proc.stdout.decode("utf-8", errors="strict").rstrip("\r\n")
    if proc.returncode == 1 and not proc.stderr.strip():
        return None
    err = proc.stderr.decode("utf-8", errors="replace").strip()
    raise KeychainUnavailableError(f"secret-tool lookup error (rc={proc.returncode}): {err}")


def _linux_set_secret(service: str, account: str, value: str) -> None:
    tool = _require_secret_tool()
    try:
        subprocess.run(
            [
                tool,
                "store",
                "--label=Corbase AI API Key",
                "service",
                service,
                "account",
                account,
            ],
            input=value.encode("utf-8"),
            capture_output=True,
            timeout=3,
            check=True,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise KeychainUnavailableError(f"secret-tool store failed: {exc}") from exc


def _linux_delete_secret(service: str, account: str) -> None:
    tool = _require_secret_tool()
    try:
        proc = subprocess.run(
            [tool, "clear", "service", service, "account", account],
            capture_output=True,
            timeout=3,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise KeychainUnavailableError(f"secret-tool clear failed: {exc}") from exc

    if proc.returncode not in (0, 1):
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise KeychainUnavailableError(f"secret-tool clear error (rc={proc.returncode}): {err}")


def get_secret(service: str, account: str) -> Optional[str]:
    """Read a secret from the OS keychain, raising KeychainUnavailableError if unavailable."""
    backend = get_keychain_backend_name()
    if backend == "macos_keychain":
        return _mac_get_secret(service, account)
    if backend == "libsecret":
        return _linux_get_secret(service, account)
    raise KeychainUnavailableError("No OS keychain backend available.")


def set_secret(service: str, account: str, value: str) -> None:
    """Write a secret into the OS keychain without passing it in CLI arguments."""
    backend = get_keychain_backend_name()
    if backend == "macos_keychain":
        _mac_set_secret(service, account, value)
        return
    if backend == "libsecret":
        _linux_set_secret(service, account, value)
        return
    raise KeychainUnavailableError("No OS keychain backend available.")


def delete_secret(service: str, account: str) -> None:
    """Delete a secret from the OS keychain (no-op if item does not exist)."""
    backend = get_keychain_backend_name()
    if backend == "macos_keychain":
        _mac_delete_secret(service, account)
        return
    if backend == "libsecret":
        _linux_delete_secret(service, account)
        return
    raise KeychainUnavailableError("No OS keychain backend available.")
