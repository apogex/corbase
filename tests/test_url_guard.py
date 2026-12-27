"""Unit tests for SSRF URL guard, blocked CIDRs, DNS pinning, and pooled async clients."""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from unittest.mock import AsyncMock, patch

import pytest

from app.ai.url_guard import (
    _BLOCKED_NETWORKS,
    close_shared_async_clients,
    create_safe_async_client,
    get_shared_async_client,
    validate_provider_url,
    validate_provider_url_async,
)


@pytest.mark.parametrize(
    "url,provider_id,allow_lan",
    [
        ("http://0.0.0.0:11434", "ollama", False),
        ("http://0.1.2.3:11434", "ollama", True),
        ("http://100.64.0.1:11434", "ollama", True),
        ("http://100.100.100.200/v1", "custom", True),
        ("http://192.0.0.1:8080/v1", "custom", True),
        ("http://[fec0::1]:11434", "ollama", True),
        ("http://[64:ff9b::169.254.169.254]:80", "custom", True),
        ("http://[2002:a9fe:a9fe::]:80", "custom", True),
        ("http://[2001:0000::1]:80", "custom", True),
        ("http://[::ffff:100.64.0.1]:11434", "ollama", True),
        ("http://[::ffff:0.0.0.1]:11434", "ollama", True),
        ("https://192.0.2.1/v1", "openai", False),
        ("https://198.18.0.1/v1", "custom", False),
        ("https://203.0.113.10/v1", "anthropic", False),
    ],
)
def test_newly_blocked_cidrs_and_non_global_cloud_ips(url: str, provider_id: str, allow_lan: bool):
    with pytest.raises(ValueError):
        validate_provider_url(url, provider_id=provider_id, allow_lan=allow_lan, resolve_dns=False)


def test_blocked_networks_list_contains_all_required_cidrs():
    expected = {
        ipaddress.ip_network("0.0.0.0/8"),
        ipaddress.ip_network("100.64.0.0/10"),
        ipaddress.ip_network("192.0.0.0/24"),
        ipaddress.ip_network("fec0::/10"),
        ipaddress.ip_network("64:ff9b::/96"),
        ipaddress.ip_network("2002::/16"),
        ipaddress.ip_network("2001::/32"),
    }
    assert expected.issubset(set(_BLOCKED_NETWORKS))


def test_validate_provider_url_async_and_dns_resolution():
    fake_public = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))]
    fake_rebind_cgnat = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("100.64.0.5", 443))]

    with patch("app.ai.url_guard.socket.getaddrinfo", return_value=fake_public):
        assert (
            asyncio.run(
                validate_provider_url_async(
                    "https://api.example.com/v1/",
                    provider_id="custom",
                    allow_lan=False,
                    resolve_dns=True,
                )
            )
            == "https://api.example.com/v1"
        )

    with patch("app.ai.url_guard.socket.getaddrinfo", return_value=fake_rebind_cgnat):
        with pytest.raises(ValueError):
            asyncio.run(
                validate_provider_url_async(
                    "https://evil.example.com/v1",
                    provider_id="custom",
                    allow_lan=True,
                    resolve_dns=True,
                )
            )


def test_safe_network_backend_pins_ip_and_blocks_rebinding():
    async def _run():
        client = create_safe_async_client(timeout=10.0, allow_lan=False, allow_loopback=False)
        try:
            backend = client._transport._pool._network_backend
            mock_inner = AsyncMock()
            mock_inner.connect_tcp = AsyncMock(return_value="pinned-stream")
            backend._inner = mock_inner

            # Resolves to public IP -> connects to pinned IP string
            with patch(
                "app.ai.url_guard.socket.getaddrinfo",
                return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))],
            ):
                stream = await backend.connect_tcp("api.example.com", 443, timeout=5.0)
                assert stream == "pinned-stream"
                assert mock_inner.connect_tcp.call_args.args[0] == "93.184.216.34"

            # Rebinds to loopback -> blocked
            with patch(
                "app.ai.url_guard.socket.getaddrinfo",
                return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443))],
            ):
                with pytest.raises(ValueError):
                    await backend.connect_tcp("rebind.example.com", 443, timeout=5.0)

            # Rebinds to metadata link-local -> blocked
            with patch(
                "app.ai.url_guard.socket.getaddrinfo",
                return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", 80))],
            ):
                with pytest.raises(ValueError):
                    await backend.connect_tcp("meta.example.com", 80, timeout=5.0)

            # Unix domain sockets blocked
            with pytest.raises(ValueError):
                await backend.connect_unix_socket("/var/run/docker.sock")
        finally:
            await client.aclose()

    asyncio.run(_run())


def test_shared_async_client_reuse_and_cleanup():
    async def _run():
        c1 = get_shared_async_client(timeout=10.0, allow_lan=False)
        c2 = get_shared_async_client(timeout=30.0, allow_lan=False)
        c3 = get_shared_async_client(timeout=10.0, allow_lan=True)
        assert c1 is c2
        assert c3 is not c1
        await close_shared_async_clients()
        assert c1.is_closed
        assert c3.is_closed
        c4 = get_shared_async_client(timeout=10.0, allow_lan=False)
        assert c4 is not c1
        await close_shared_async_clients()

    asyncio.run(_run())
