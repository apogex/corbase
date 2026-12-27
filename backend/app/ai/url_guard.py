"""URL validation, SSRF protection, and privacy classification for AI provider endpoints."""

from __future__ import annotations

import ipaddress
import socket
from typing import Any, Literal
from urllib.parse import urlsplit, urlunsplit

PrivacyMode = Literal["local", "loopback_unverified", "cloud"]

_BLOCKED_HOSTNAMES = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "instance-data",
    }
)
_LOOPBACK_NAMES = frozenset({"localhost", "127.0.0.1", "::1"})


def _normalize_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        return ip_obj.ipv4_mapped
    return ip_obj


def _is_blocked_ip(raw_ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    ip = _normalize_ip(raw_ip)
    return bool(ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified)


def _is_loopback_ip(raw_ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return _normalize_ip(raw_ip).is_loopback


def _is_private_lan_ip(raw_ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    ip = _normalize_ip(raw_ip)
    return bool(ip.is_private and not ip.is_loopback and not ip.is_link_local and not ip.is_unspecified)


def _resolve_host_ips(host: str, port: int, *, resolve_dns: bool) -> list[ipaddress.IPv4Address | ipaddress.IPv6Address]:
    """Return IP addresses for host. Falls back cleanly for IP literals without DNS."""
    try:
        return [ipaddress.ip_address(host)]
    except ValueError:
        pass
    if not resolve_dns:
        return []
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValueError(f"Could not resolve hostname '{host}': {exc}") from exc
    out: list[ipaddress.IPv4Address | ipaddress.IPv6Address] = []
    seen: set[str] = set()
    for info in infos:
        addr = info[4][0]
        if addr in seen:
            continue
        seen.add(addr)
        try:
            out.append(ipaddress.ip_address(addr.split("%", 1)[0]))
        except ValueError:
            continue
    return out


def validate_provider_url(
    raw: str,
    *,
    provider_id: str,
    allow_lan: bool = False,
    resolve_dns: bool = False,
) -> str:
    """Validate and normalize a provider base URL, blocking SSRF and unsafe schemes."""
    s = (raw or "").strip()
    if not s:
        raise ValueError("Server URL cannot be empty.")
    if any(ch.isspace() or ord(ch) < 32 for ch in s):
        raise ValueError("Server URL contains invalid whitespace or control characters.")

    parts = urlsplit(s)
    scheme = (parts.scheme or "").lower()
    if scheme not in ("http", "https"):
        raise ValueError("Server URL must start with http:// or https://.")
    if parts.username or parts.password:
        raise ValueError("Embedded credentials in URL are not allowed.")
    host = (parts.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise ValueError("Server URL must include a valid hostname.")
    if host in _BLOCKED_HOSTNAMES:
        raise ValueError(f"Access to metadata host '{host}' is blocked.")
    if parts.query or parts.fragment:
        raise ValueError("Server URL must not contain query parameters or fragments.")

    try:
        port = parts.port or (443 if scheme == "https" else 80)
    except ValueError as exc:
        raise ValueError(f"Invalid port in URL: {exc}") from exc

    ips = _resolve_host_ips(host, port, resolve_dns=resolve_dns)
    is_literal_ip = False
    try:
        ipaddress.ip_address(host)
        is_literal_ip = True
    except ValueError:
        pass

    # Check IP literals (including IPv4-mapped IPv6 like ::ffff:169.254.169.254) and resolved DNS IPs.
    for ip in ips:
        if _is_blocked_ip(ip):
            raise ValueError(f"Blocked IP address '{ip}' in provider URL.")

    all_loopback = (host in _LOOPBACK_NAMES) if not ips else all(_is_loopback_ip(ip) for ip in ips)
    any_lan = any(_is_private_lan_ip(ip) for ip in ips)

    if provider_id == "ollama":
        if not all_loopback:
            if allow_lan and any_lan and all(_is_loopback_ip(ip) or _is_private_lan_ip(ip) for ip in ips):
                pass
            elif not is_literal_ip and not ips and allow_lan:
                pass
            else:
                raise ValueError(
                    "Local Ollama server must use a loopback address (127.0.0.1 / localhost). "
                    "Enable 'Allow local network' explicitly for LAN hosts."
                )
    else:
        if not all_loopback:
            if any_lan and not allow_lan:
                raise ValueError(
                    "Private LAN IP addresses require explicitly enabling 'Allow local network'."
                )
            if scheme != "https" and not (allow_lan and any_lan):
                raise ValueError("Remote endpoints must use HTTPS.")

    # Normalize trailing slash cleanly.
    path = (parts.path or "").rstrip("/")
    netloc = f"[{host}]" if ":" in host else host
    if parts.port is not None:
        netloc = f"{netloc}:{parts.port}"
    return urlunsplit((scheme, netloc, path, "", ""))


def normalize_ollama_base_url(raw: str) -> str:
    """Strip optional trailing /v1 so users can paste either Ollama or OpenAI-compat local URL."""
    s = (raw or "").strip().rstrip("/")
    if s.lower().endswith("/v1"):
        s = s[:-3].rstrip("/")
    return s or "http://127.0.0.1:11434"


def is_loopback_url(raw: str) -> bool:
    if not raw:
        return False
    try:
        parts = urlsplit(raw.strip())
        host = (parts.hostname or "").strip().lower().rstrip(".")
        if host in _LOOPBACK_NAMES:
            return True
        try:
            return _is_loopback_ip(ipaddress.ip_address(host))
        except ValueError:
            return False
    except Exception:
        return False


def classify_endpoint_privacy(
    provider_id: str,
    base_url: str = "",
    *,
    model_id: str = "",
    ollama_remote_host: str | None = None,
) -> PrivacyMode:
    """Classify endpoint honestly so UI never falsely claims '100% Local'."""
    pid = (provider_id or "").strip().lower()
    if pid == "ollama":
        if ollama_remote_host or (model_id or "").strip().lower().endswith(":cloud"):
            return "cloud"
        if is_loopback_url(base_url or "http://127.0.0.1:11434"):
            return "local"
        return "loopback_unverified"
    if pid == "custom" and is_loopback_url(base_url):
        return "loopback_unverified"
    return "cloud"


def create_safe_async_client(timeout: float = 90.0) -> Any:
    """Create a lazy-imported httpx.AsyncClient with redirects and env proxies disabled."""
    import httpx

    return httpx.AsyncClient(
        timeout=httpx.Timeout(timeout, connect=10.0),
        follow_redirects=False,
        trust_env=False,
    )
