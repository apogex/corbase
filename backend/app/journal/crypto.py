"""Password-based AES-256-GCM encryption/decryption for journal backups (.corbase-journal)."""

from __future__ import annotations

import base64
import json
import os
from typing import Any

_AAD = b"corbase-journal-v1"
_LEGACY_AAD = b"hmjournal-v1"
_FORMAT = "corbase-journal"
_LEGACY_FORMAT = "hmjournal"
_ITERATIONS = 600_000
_MIN_PASSWORD_LEN = 8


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


def encrypt_journal_bundle(bundle: dict[str, Any], password: str) -> dict[str, Any]:
    """Encrypt a journal bundle dictionary into an AES-256-GCM .corbase-journal JSON envelope."""
    if not isinstance(password, str) or len(password) < _MIN_PASSWORD_LEN:
        raise ValueError(f"Password must be at least {_MIN_PASSWORD_LEN} characters.")

    salt = os.urandom(16)
    nonce = os.urandom(12)
    key = _derive_key(password, salt, _ITERATIONS)
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    plaintext = json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, _AAD)

    return {
        "format": _FORMAT,
        "version": 1,
        "kdf": "pbkdf2-sha256",
        "iterations": _ITERATIONS,
        "cipher": "aes-256-gcm",
        "salt": base64.b64encode(salt).decode("ascii"),
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "ciphertext": base64.b64encode(ciphertext).decode("ascii"),
    }


def decrypt_journal_bundle(envelope: dict[str, Any], password: str) -> dict[str, Any]:
    """Decrypt a .corbase-journal envelope (with silent fallback for legacy .hmjournal)."""
    if not isinstance(password, str) or not password:
        raise ValueError("Password is required for encrypted backup.")
    if not isinstance(envelope, dict):
        raise ValueError("Invalid encrypted backup format.")
    fmt = envelope.get("format")
    if fmt == _FORMAT:
        aad = _AAD
    elif fmt == _LEGACY_FORMAT:
        aad = _LEGACY_AAD
    else:
        raise ValueError("Invalid encrypted backup format.")
    if envelope.get("cipher") != "aes-256-gcm" or envelope.get("kdf") != "pbkdf2-sha256":
        raise ValueError("Unsupported backup cipher or KDF.")

    try:
        iterations = int(envelope.get("iterations", 0))
    except (TypeError, ValueError) as exc:
        raise ValueError("Invalid KDF iterations in backup file.") from exc
    if not (10_000 <= iterations <= 2_000_000):
        raise ValueError("Invalid KDF iterations in backup file.")

    try:
        salt = base64.b64decode(str(envelope["salt"]), validate=True)
        nonce = base64.b64decode(str(envelope["nonce"]), validate=True)
        ciphertext = base64.b64decode(str(envelope["ciphertext"]), validate=True)
    except Exception as exc:
        raise ValueError("Invalid password or corrupted backup file.") from exc

    key = _derive_key(password, salt, iterations)
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    try:
        plaintext = AESGCM(key).decrypt(nonce, ciphertext, aad)
        data = json.loads(plaintext.decode("utf-8"))
    except (InvalidTag, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid password or corrupted backup file.") from exc

    if not isinstance(data, dict):
        raise ValueError("Corrupted backup payload.")
    return data
