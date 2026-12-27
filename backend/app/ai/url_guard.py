"""URL validation, SSRF protection, DNS-pinned HTTP clients, and privacy classification."""

from __future__ import annotations

import asyncio
from contextvars import ContextVar
import ipaddress
import logging
import socket
from typing import Any, Literal, Optional
from urllib.parse import urlsplit, urlunsplit

logger = logging.getLogger(__name__)

PrivacyMode = Literal["local", "loopback_unverified", "cloud"]

_BLOCKED_HOSTNAMES = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "instance-data",
    }
)
_LOOPBACK_NAMES = frozenset({"localhost", "127.0.0.1", "::1"})

# Explicitly blocked special-purpose IPv4/IPv6 networks (defense in depth alongside stdlib flags).
_BLOCKED_NETWORKS: tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...] = (
    ipaddress.ip_network("0.0.0.0/8"),      # "This network" / unspecified range
    ipaddress.ip_network("100.64.0.0/10"),  # CGNAT / Tailscale / shared address space
    ipaddress.ip_network("192.0.0.0/24"),   # IETF protocol assignments
    ipaddress.ip_network("fec0::/10"),      # Deprecated IPv6 site-local
    ipaddress.ip_network("64:ff9b::/96"),   # NAT64 well-known prefix
    ipaddress.ip_network("2002::/16"),      # 6to4 transition prefix
    ipaddress.ip_network("2001::/32"),      # Teredo transition prefix
    ipaddress.ip_network("fd00:ec2::254/128"),  # AWS EC2 IMDSv6 link-local metadata endpoint
)

_CURRENT_REQUEST_SCHEME: ContextVar[Optional[str]] = ContextVar("_CURRENT_REQUEST_SCHEME", default=None)


def _normalize_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        return ip_obj.ipv4_mapped
    return ip_obj


def _is_blocked_ip(raw_ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    for candidate in (raw_ip, _normalize_ip(raw_ip)):
        if candidate.is_link_local or candidate.is_multicast or candidate.is_reserved or candidate.is_unspecified:
            return True
        for net in _BLOCKED_NETWORKS:
            if candidate.version == net.version and candidate in net:
                return True
    return False


def _is_loopback_ip(raw_ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return _normalize_ip(raw_ip).is_loopback


def _is_private_lan_ip(raw_ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if _is_blocked_ip(raw_ip):
        return False
    ip = _normalize_ip(raw_ip)
    return bool(ip.is_private and not ip.is_loopback and not ip.is_link_local and not ip.is_unspecified)


def _is_global_ip(raw_ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if _is_blocked_ip(raw_ip):
        return False
    ip = _normalize_ip(raw_ip)
    return bool(ip.is_global)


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
            all_loopback_or_lan = bool(ips) and all(
                _is_loopback_ip(ip) or _is_private_lan_ip(ip) for ip in ips
            )
            if scheme != "https" and not (allow_lan and any_lan and all_loopback_or_lan):
                raise ValueError("Remote endpoints must use HTTPS.")
            # Reject non-global IPs for non-loopback/non-LAN cloud endpoints.
            for ip in ips:
                if _is_loopback_ip(ip):
                    continue
                if allow_lan and _is_private_lan_ip(ip):
                    continue
                if not _is_global_ip(ip):
                    raise ValueError(f"Non-global IP address '{ip}' is not allowed for remote provider URL.")

    # Normalize trailing slash cleanly.
    path = (parts.path or "").rstrip("/")
    netloc = f"[{host}]" if ":" in host else host
    if parts.port is not None:
        netloc = f"{netloc}:{parts.port}"
    return urlunsplit((scheme, netloc, path, "", ""))


async def validate_provider_url_async(
    raw: str,
    *,
    provider_id: str,
    allow_lan: bool = False,
    resolve_dns: bool = False,
) -> str:
    """Offload URL validation (including DNS resolution) off the asyncio event loop."""
    return await asyncio.to_thread(
        validate_provider_url,
        raw,
        provider_id=provider_id,
        allow_lan=allow_lan,
        resolve_dns=resolve_dns,
    )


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


def _build_safe_transport(*, allow_lan: bool = False, allow_loopback: bool = True) -> Any:
    """Build an httpx.AsyncHTTPTransport with a DNS-validating, IP-pinning network backend."""
    import httpcore
    import httpx
    from httpcore._backends.auto import AutoBackend

    class _SafeNetworkBackend(httpcore.AsyncNetworkBackend):
        def __init__(self, inner: httpcore.AsyncNetworkBackend) -> None:
            self._inner = inner

        async def connect_tcp(
            self,
            host: str,
            port: int,
            timeout: float | None = None,
            local_address: str | None = None,
            socket_options: Any = None,
        ) -> Any:
            clean_host = (host or "").strip().lower().rstrip(".")
            if not clean_host:
                raise ValueError("Empty hostname in outbound request.")
            if clean_host in _BLOCKED_HOSTNAMES:
                raise ValueError(f"Access to metadata host '{clean_host}' is blocked.")
            ips = await asyncio.to_thread(_resolve_host_ips, clean_host, port, resolve_dns=True)
            if not ips:
                raise ValueError(f"Could not resolve hostname '{clean_host}'.")
            scheme = _CURRENT_REQUEST_SCHEME.get()
            is_plaintext_http = (scheme == "http") or (scheme is None and port == 80)
            for ip in ips:
                if _is_blocked_ip(ip):
                    raise ValueError(f"Blocked IP address '{ip}' resolved for '{clean_host}'.")
                if _is_loopback_ip(ip):
                    if not allow_loopback:
                        raise ValueError(f"Loopback IP '{ip}' is not allowed for '{clean_host}'.")
                elif _is_private_lan_ip(ip):
                    if not allow_lan:
                        raise ValueError(
                            f"Private LAN IP '{ip}' resolved for '{clean_host}' requires 'Allow local network'."
                        )
                elif not _is_global_ip(ip):
                    raise ValueError(f"Non-global IP '{ip}' resolved for '{clean_host}'.")
                elif is_plaintext_http:
                    raise ValueError(f"Plaintext HTTP connection to non-local IP '{ip}' is blocked.")

            # Pin the TCP connect to the validated IP to prevent DNS rebinding TOCTOU.
            # TLS SNI and the HTTP Host header remain anchored to the original hostname inside httpcore.
            last_exc: Optional[Exception] = None
            for ip in ips:
                try:
                    return await self._inner.connect_tcp(
                        str(ip),
                        port,
                        timeout=timeout,
                        local_address=local_address,
                        socket_options=socket_options,
                    )
                except Exception as exc:
                    last_exc = exc
            assert last_exc is not None
            raise last_exc

        async def connect_unix_socket(
            self,
            path: str,
            timeout: float | None = None,
            socket_options: Any = None,
        ) -> Any:
            raise ValueError("Unix domain socket connections are blocked.")

        async def sleep(self, seconds: float) -> None:
            await self._inner.sleep(seconds)

    class _SafeAsyncHTTPTransport(httpx.AsyncHTTPTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            scheme = (request.url.scheme or "").lower()
            token = _CURRENT_REQUEST_SCHEME.set(scheme)
            try:
                return await super().handle_async_request(request)
            finally:
                _CURRENT_REQUEST_SCHEME.reset(token)

    transport = _SafeAsyncHTTPTransport(
        trust_env=False,
        limits=httpx.Limits(max_keepalive_connections=16, max_connections=32, keepalive_expiry=30.0),
    )
    pool = getattr(transport, "_pool", None)
    if pool is not None and hasattr(pool, "_network_backend"):
        pool._network_backend = _SafeNetworkBackend(AutoBackend())
    return transport


def create_safe_async_client(
    timeout: float = 90.0,
    *,
    allow_lan: bool = False,
    allow_loopback: bool = True,
) -> Any:
    """Create a lazy-imported httpx.AsyncClient with redirects, env proxies disabled, and DNS pinning."""
    import httpx

    return httpx.AsyncClient(
        timeout=httpx.Timeout(timeout, connect=10.0),
        follow_redirects=False,
        trust_env=False,
        transport=_build_safe_transport(allow_lan=allow_lan, allow_loopback=allow_loopback),
    )


# Pooled shared clients keyed by (loop_id, allow_lan, allow_loopback) -> (loop, client).
_SHARED_CLIENTS: dict[tuple[int, bool, bool], tuple[asyncio.AbstractEventLoop, Any]] = {}


def _prune_dead_shared_clients() -> None:
    stale_keys = [
        key
        for key, (loop, client) in _SHARED_CLIENTS.items()
        if loop.is_closed() or getattr(client, "is_closed", False)
    ]
    for key in stale_keys:
        _SHARED_CLIENTS.pop(key, None)


def get_shared_async_client(
    timeout: float = 90.0,
    *,
    allow_lan: bool = False,
    allow_loopback: bool = True,
) -> Any:
    """Return a loop-scoped pooled httpx.AsyncClient with DNS-pinning transport."""
    _prune_dead_shared_clients()
    loop = asyncio.get_running_loop()
    key = (id(loop), bool(allow_lan), bool(allow_loopback))
    existing = _SHARED_CLIENTS.get(key)
    if existing is not None:
        cached_loop, client = existing
        if cached_loop is loop and not loop.is_closed() and not getattr(client, "is_closed", False):
            return client
    client = create_safe_async_client(
        timeout=timeout,
        allow_lan=allow_lan,
        allow_loopback=allow_loopback,
    )
    _SHARED_CLIENTS[key] = (loop, client)
    return client


async def close_shared_async_clients() -> None:
    """Close and clear all pooled shared httpx.AsyncClient instances."""
    items = list(_SHARED_CLIENTS.items())
    _SHARED_CLIENTS.clear()
    try:
        cur_loop = asyncio.get_running_loop()
    except RuntimeError:
        cur_loop = None
    for _, (loop, client) in items:
        if loop.is_closed() or getattr(client, "is_closed", False):
            continue
        if cur_loop is not None and loop is not cur_loop:
            continue
        try:
            await client.aclose()
        except Exception as exc:
            logger.debug("Error closing shared AI AsyncClient: %s", exc)
