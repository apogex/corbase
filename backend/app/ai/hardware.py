"""Instant (<5 ms, stdlib-only) hardware detection and local LLM recommendations."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path
from typing import Any


@lru_cache(maxsize=1)
def _cached_platform_info() -> tuple[str, str, bool]:
    sys_name = platform.system().lower()
    arch = platform.machine().lower()
    is_apple_silicon = sys_name == "darwin" and arch in ("arm64", "aarch64")
    return sys_name, arch, is_apple_silicon


@lru_cache(maxsize=1)
def _read_total_ram_gb() -> float:
    sys_name = platform.system().lower()
    if sys_name == "darwin":
        try:
            out = subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True, timeout=2.0).strip()
            return round(int(out) / (1024**3), 1)
        except Exception:
            pass
    elif sys_name == "linux":
        try:
            meminfo = Path("/proc/meminfo").read_text(encoding="utf-8")
            for line in meminfo.splitlines():
                if line.startswith("MemTotal:"):
                    kb = int(line.split()[1])
                    return round(kb / (1024**2), 1)
        except Exception:
            pass
    try:
        pages = os.sysconf("SC_PHYS_PAGES")
        page_size = os.sysconf("SC_PAGE_SIZE")
        if pages > 0 and page_size > 0:
            return round((pages * page_size) / (1024**3), 1)
    except Exception:
        pass
    return 0.0


@lru_cache(maxsize=1)
def _read_cpu_brand() -> str:
    sys_name = platform.system().lower()
    if sys_name == "darwin":
        try:
            return subprocess.check_output(
                ["sysctl", "-n", "machdep.cpu.brand_string"],
                text=True,
                timeout=2.0,
            ).strip()
        except Exception:
            pass
    elif sys_name == "linux":
        try:
            for line in Path("/proc/cpuinfo").read_text(encoding="utf-8").splitlines():
                if line.startswith("model name"):
                    return line.split(":", 1)[1].strip()
        except Exception:
            pass
    return platform.processor() or platform.machine() or "Unknown CPU"


def _read_free_disk_gb() -> float:
    try:
        usage = shutil.disk_usage(Path.home())
        return round(usage.free / (1024**3), 1)
    except Exception:
        return 0.0


def recommend_for_hardware(*, is_apple_silicon: bool, ram_gb: float) -> dict[str, Any]:
    """Pure deterministic recommendation logic (easy to unit-test across all tiers)."""
    if is_apple_silicon and ram_gb >= 23.0:
        return {
            "tier": "high",
            "gpu_accelerated": True,
            "recommended_model": "qwen2.5:14b",
            "fast_model": "qwen2.5:7b",
            "recommended_num_ctx": 16384,
            "models_catalog": [
                {"id": "qwen2.5:14b", "label": "Qwen 2.5 14B", "size_gb": 9.0, "tier": "quality", "tools": True},
                {"id": "qwen2.5:7b", "label": "Qwen 2.5 7B", "size_gb": 4.7, "tier": "balanced", "tools": True},
                {"id": "qwen2.5:3b", "label": "Qwen 2.5 3B", "size_gb": 1.9, "tier": "fast", "tools": True},
            ],
        }
    if is_apple_silicon and ram_gb >= 15.0:
        return {
            "tier": "recommended",
            "gpu_accelerated": True,
            "recommended_model": "qwen2.5:7b",
            "fast_model": "qwen2.5:3b",
            "recommended_num_ctx": 12288,
            "models_catalog": [
                {"id": "qwen2.5:7b", "label": "Qwen 2.5 7B", "size_gb": 4.7, "tier": "quality", "tools": True},
                {"id": "qwen2.5:3b", "label": "Qwen 2.5 3B", "size_gb": 1.9, "tier": "fast", "tools": True},
                {"id": "llama3.2:3b", "label": "Llama 3.2 3B", "size_gb": 2.0, "tier": "fast", "tools": True},
            ],
        }
    if is_apple_silicon:
        return {
            "tier": "compact",
            "gpu_accelerated": True,
            "recommended_model": "qwen2.5:3b",
            "fast_model": "qwen2.5:3b",
            "recommended_num_ctx": 8192,
            "models_catalog": [
                {"id": "qwen2.5:3b", "label": "Qwen 2.5 3B", "size_gb": 1.9, "tier": "fast", "tools": True},
                {"id": "llama3.2:3b", "label": "Llama 3.2 3B", "size_gb": 2.0, "tier": "fast", "tools": True},
            ],
        }
    return {
        "tier": "cpu_only",
        "gpu_accelerated": False,
        "recommended_model": "qwen2.5:3b",
        "fast_model": "qwen2.5:3b",
        "recommended_num_ctx": 8192,
        "models_catalog": [
            {"id": "qwen2.5:3b", "label": "Qwen 2.5 3B", "size_gb": 1.9, "tier": "fast", "tools": True},
        ],
    }


def detect_ollama_installed() -> bool:
    """Return True if the Ollama CLI or macOS desktop app is installed locally."""
    if shutil.which("ollama") is not None:
        return True
    if platform.system().lower() == "darwin":
        for candidate in (Path("/Applications/Ollama.app"), Path.home() / "Applications" / "Ollama.app"):
            if candidate.exists():
                return True
    return False


def detect_local_llm_hardware() -> dict[str, Any]:
    """Detect OS, CPU, RAM, and free disk space to recommend an optimal local LLM."""
    sys_name, arch, is_apple_silicon = _cached_platform_info()
    ram_gb = _read_total_ram_gb()
    free_disk_gb = _read_free_disk_gb()
    cpu_brand = _read_cpu_brand()
    rec = recommend_for_hardware(is_apple_silicon=is_apple_silicon, ram_gb=ram_gb)
    return {
        "platform": sys_name,
        "arch": arch,
        "cpu_brand": cpu_brand,
        "is_apple_silicon": is_apple_silicon,
        "ram_gb": ram_gb,
        "free_disk_gb": free_disk_gb,
        "ollama_installed": detect_ollama_installed(),
        **rec,
    }
