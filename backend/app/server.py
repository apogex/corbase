"""Standalone Uvicorn server entrypoint for Corbase desktop and local runs."""

from __future__ import annotations

import argparse
import contextlib
import ipaddress
import os
import socket
import sys
from pathlib import Path
from typing import Iterator, Optional

import uvicorn

# Support running directly via `python backend/app/server.py` as well as `python -m app.server`.
_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))


class CorbaseServer(uvicorn.Server):
    """Uvicorn server subclass announcing the bound port and ensuring clean DuckDB CHECKPOINT exit."""

    def _extract_bound_port(self, sockets: Optional[list[socket.socket]]) -> Optional[int]:
        for srv in getattr(self, "servers", []) or []:
            for sock in getattr(srv, "sockets", []) or []:
                addr = sock.getsockname()
                if isinstance(addr, tuple) and len(addr) >= 2:
                    return int(addr[1])
        for sock in sockets or []:
            addr = sock.getsockname()
            if isinstance(addr, tuple) and len(addr) >= 2:
                return int(addr[1])
        return None

    async def startup(self, sockets: Optional[list[socket.socket]] = None) -> None:
        await super().startup(sockets=sockets)
        bound_port = self._extract_bound_port(sockets)
        if bound_port is not None:
            sys.stdout.write(f"CORBASE_READY port={bound_port}\n")
            sys.stdout.flush()

    async def shutdown(self, sockets: Optional[list[socket.socket]] = None) -> None:
        try:
            await super().shutdown(sockets=sockets)
        finally:
            from app.db import close_pools

            close_pools()

    @contextlib.contextmanager
    def capture_signals(self) -> Iterator[None]:
        with super().capture_signals():
            try:
                yield
            finally:
                # Allow graceful SIGTERM/SIGINT shutdown to return exit code 0 instead of re-raising.
                if not self.force_exit and hasattr(self, "_captured_signals"):
                    self._captured_signals.clear()


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run standalone Corbase server")
    parser.add_argument(
        "--host",
        default=os.environ.get("CORBASE_HOST") or os.environ.get("HEALTH_MONITOR_HOST", "127.0.0.1"),
        help="Bind interface (default: 127.0.0.1)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("CORBASE_PORT") or os.environ.get("HEALTH_MONITOR_PORT", "8000")),
        help="Bind port (use 0 for an OS-assigned ephemeral port)",
    )
    parser.add_argument(
        "--log-level",
        default=os.environ.get("CORBASE_LOG_LEVEL") or os.environ.get("HEALTH_MONITOR_LOG_LEVEL", "info"),
        help="Uvicorn log level",
    )
    parser.add_argument(
        "--data-dir",
        default=None,
        help="Override CORBASE_DATA_DIR",
    )
    parser.add_argument(
        "--static-dir",
        default=None,
        help="Override CORBASE_STATIC_DIR",
    )
    parser.add_argument(
        "--token",
        default=None,
        help="Override CORBASE_TOKEN for X-Corbase-Token API auth",
    )
    parser.add_argument(
        "--token-stdin",
        action="store_true",
        help="Read CORBASE_TOKEN from stdin (one line) before binding",
    )
    parser.add_argument(
        "--no-access-log",
        action="store_true",
        help="Disable Uvicorn HTTP access logs",
    )
    return parser.parse_args(argv)


def _is_loopback_host(host: str) -> bool:
    cleaned = host.strip()
    if cleaned.startswith("[") and cleaned.endswith("]"):
        cleaned = cleaned[1:-1]
    if cleaned.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(cleaned).is_loopback
    except ValueError:
        return False


def validate_bind_security(host: str, token: Optional[str] = None) -> None:
    """Refuse to bind a non-loopback interface without an API authentication token."""
    effective_token = (
        token
        if token is not None
        else (os.environ.get("CORBASE_TOKEN") or os.environ.get("HEALTH_MONITOR_TOKEN") or "")
    )
    if not _is_loopback_host(host) and not effective_token.strip():
        raise SystemExit(
            f"Refusing to bind non-loopback host {host!r} without CORBASE_TOKEN / --token. "
            "Set a token or bind to 127.0.0.1."
        )


def _read_token_from_stdin() -> str:
    """Read a single-line API token from stdin and reject empty input."""
    raw = sys.stdin.readline()
    token = raw.rstrip("\r\n").strip()
    if not token:
        raise SystemExit("Expected a non-empty CORBASE_TOKEN line on stdin for --token-stdin.")
    return token


def main(argv: Optional[list[str]] = None) -> None:
    args = parse_args(argv)
    if args.token_stdin and args.token is not None:
        raise SystemExit("Cannot combine --token and --token-stdin.")

    resolved_token = _read_token_from_stdin() if args.token_stdin else args.token
    validate_bind_security(args.host, resolved_token)

    if args.data_dir is not None:
        os.environ["CORBASE_DATA_DIR"] = args.data_dir
    if args.static_dir is not None:
        os.environ["CORBASE_STATIC_DIR"] = args.static_dir
    if resolved_token is not None:
        os.environ["CORBASE_TOKEN"] = resolved_token

    from app.config import get_settings

    get_settings.cache_clear()

    from app.db import close_pools
    from app.main import app

    config = uvicorn.Config(
        app,
        host=args.host,
        port=args.port,
        log_level=args.log_level,
        access_log=not args.no_access_log,
        timeout_graceful_shutdown=5,
        loop="asyncio",
        http="h11",
        ws="none",
    )
    server = CorbaseServer(config)
    try:
        server.run()
    finally:
        close_pools()


if __name__ == "__main__":
    main()
