"""Instant (<5 ms, stdlib-only) hardware detection and local LLM recommendations."""

from __future__ import annotations

import os
import platform
import re
import shlex
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path
from typing import Any

MIN_GPU_VRAM_GB = 3.5
RECOMMENDED_GPU_VRAM_GB = 7.5
HIGH_GPU_VRAM_GB = 15.0

_BACKEND_PRIORITY = {"cuda": 3, "rocm": 2, "vulkan": 1, "none": 0}
_PCI_SLOT_RE = re.compile(r"^[0-9a-fA-F]{4}:[0-9a-fA-F]{2}:[0-9a-fA-F]{2}\.[0-9a-fA-F]$")
_DRM_CARD_RE = re.compile(r"^card\d+$")
_LINUX_OLLAMA_PATHS = (
    Path("/usr/local/bin/ollama"),
    Path("/usr/bin/ollama"),
)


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


def _find_executable(name: str, fallbacks: tuple[str, ...] = ()) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    for candidate in fallbacks:
        p = Path(candidate)
        if p.is_file() and os.access(p, os.X_OK):
            return str(p)
    return None


def _read_positive_int(path: Path) -> int | None:
    try:
        raw = path.read_text(encoding="utf-8").strip()
        val = int(raw)
        return val if val > 0 else None
    except Exception:
        return None


def _detect_nvidia_gpus() -> list[tuple[str, float, str]]:
    nvidia_smi = _find_executable("nvidia-smi", ("/usr/bin/nvidia-smi", "/usr/local/bin/nvidia-smi"))
    if not nvidia_smi:
        return []
    gpus: list[tuple[str, float, str]] = []
    try:
        out = subprocess.check_output(
            [nvidia_smi, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            text=True,
            timeout=2.0,
            stderr=subprocess.DEVNULL,
        )
        for line in out.splitlines():
            line = line.strip()
            if not line or "," not in line:
                continue
            name_raw, mem_raw = line.rsplit(",", 1)
            mem_raw = mem_raw.strip()
            if not mem_raw or mem_raw.upper() in ("[N/A]", "N/A"):
                continue
            try:
                mib = float(mem_raw)
            except ValueError:
                continue
            if mib <= 0:
                continue
            name = name_raw.strip() or "NVIDIA GPU"
            vram_gb = round(mib / 1024.0, 1)
            gpus.append((name, vram_gb, "cuda"))
    except Exception:
        return []
    return gpus


def _lookup_pci_gpu_name(device_dir: Path, vendor_prefix: str) -> str | None:
    try:
        product_file = device_dir / "product_name"
        if product_file.is_file():
            product_name = product_file.read_text(encoding="utf-8").strip()
            if product_name:
                return product_name
    except Exception:
        pass
    try:
        slot = device_dir.resolve().name
        if not _PCI_SLOT_RE.fullmatch(slot):
            return None
        lspci = _find_executable("lspci", ("/usr/bin/lspci", "/sbin/lspci"))
        if not lspci:
            return None
        out = subprocess.check_output(
            [lspci, "-s", slot, "-mm"],
            text=True,
            timeout=1.5,
            stderr=subprocess.DEVNULL,
        )
        for line in out.splitlines():
            line = line.strip()
            if not line:
                continue
            fields = shlex.split(line)
            if len(fields) < 4:
                return None
            device_field = fields[3].strip()
            if not device_field:
                return None
            match = re.search(r"\[([^\]]+)\]", device_field)
            name = match.group(1).strip() if match else device_field
            if not name:
                return None
            if not name.lower().startswith(vendor_prefix.lower()):
                name = f"{vendor_prefix} {name}"
            return name
    except Exception:
        return None
    return None


def _detect_drm_gpus(
    drm_root: Path = Path("/sys/class/drm"),
    kfd_path: Path = Path("/dev/kfd"),
    dri_dir: Path = Path("/dev/dri"),
) -> list[tuple[str, float, str]]:
    if not drm_root.is_dir():
        return []
    try:
        has_kfd = kfd_path.exists()
    except OSError:
        has_kfd = False
    try:
        has_render = dri_dir.is_dir() and any(p.name.startswith("renderD") for p in dri_dir.iterdir())
    except OSError:
        has_render = False

    gpus: list[tuple[str, float, str]] = []
    try:
        entries = sorted(drm_root.iterdir(), key=lambda p: p.name)
    except OSError:
        return []

    for entry in entries:
        if not _DRM_CARD_RE.fullmatch(entry.name):
            continue
        device_dir = entry / "device"
        if not device_dir.is_dir():
            continue
        try:
            vendor = (device_dir / "vendor").read_text(encoding="utf-8").strip().lower()
        except Exception:
            continue

        if vendor == "0x1002":
            # Strictly dedicated VRAM; never read mem_info_gtt_total (system RAM aperture).
            vram_bytes = _read_positive_int(device_dir / "mem_info_vram_total")
            if vram_bytes is None:
                continue
            vram_gb = round(vram_bytes / (1024**3), 1)
            backend = "rocm" if has_kfd else ("vulkan" if has_render else "none")
            name = _lookup_pci_gpu_name(device_dir, "AMD") or "AMD GPU"
            gpus.append((name, vram_gb, backend))
        elif vendor == "0x8086":
            # Intel iGPUs lack dedicated lmem_total_bytes / mem_info_vram_total.
            vram_bytes = _read_positive_int(entry / "lmem_total_bytes")
            if vram_bytes is None:
                vram_bytes = _read_positive_int(device_dir / "mem_info_vram_total")
            if vram_bytes is None:
                continue
            vram_gb = round(vram_bytes / (1024**3), 1)
            backend = "vulkan" if has_render else "none"
            name = _lookup_pci_gpu_name(device_dir, "Intel") or "Intel Arc GPU"
            gpus.append((name, vram_gb, backend))
    return gpus


def _select_best_gpu(candidates: list[tuple[str, float, str]]) -> tuple[str | None, float | None, str]:
    if not candidates:
        return None, None, "none"
    return max(candidates, key=lambda c: (c[2] != "none", c[1], _BACKEND_PRIORITY.get(c[2], 0)))


@lru_cache(maxsize=1)
def _cached_linux_gpu_info() -> tuple[str | None, float | None, str]:
    return _select_best_gpu(_detect_nvidia_gpus() + _detect_drm_gpus())


def _build_tier(tier: str) -> dict[str, Any]:
    if tier == "high":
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
    if tier == "recommended":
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
    if tier == "compact":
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


def recommend_for_hardware(
    *,
    is_apple_silicon: bool,
    ram_gb: float,
    gpu_vram_gb: float | None = None,
    gpu_backend: str | None = None,
) -> dict[str, Any]:
    """Pure deterministic recommendation logic (easy to unit-test across all tiers)."""
    if is_apple_silicon:
        if ram_gb >= 23.0:
            return _build_tier("high")
        if ram_gb >= 15.0:
            return _build_tier("recommended")
        return _build_tier("compact")

    has_usable_gpu = (
        gpu_vram_gb is not None
        and gpu_vram_gb >= MIN_GPU_VRAM_GB
        and gpu_backend != "none"
    )
    if has_usable_gpu:
        assert gpu_vram_gb is not None
        if gpu_vram_gb >= HIGH_GPU_VRAM_GB:
            return _build_tier("high")
        if gpu_vram_gb >= RECOMMENDED_GPU_VRAM_GB:
            return _build_tier("recommended")
        return _build_tier("compact")
    return _build_tier("cpu_only")


def detect_ollama_installed() -> bool:
    """Return True if the Ollama CLI or macOS desktop app is installed locally."""
    if shutil.which("ollama") is not None:
        return True
    sys_name = platform.system().lower()
    if sys_name == "darwin":
        for candidate in (Path("/Applications/Ollama.app"), Path.home() / "Applications" / "Ollama.app"):
            if candidate.exists():
                return True
    elif sys_name == "linux":
        for candidate in (*_LINUX_OLLAMA_PATHS, Path.home() / ".local" / "bin" / "ollama"):
            if candidate.is_file() and os.access(candidate, os.X_OK):
                return True
    return False


def detect_local_llm_hardware() -> dict[str, Any]:
    """Detect OS, CPU, GPU, RAM, and free disk space to recommend an optimal local LLM."""
    sys_name, arch, is_apple_silicon = _cached_platform_info()
    ram_gb = _read_total_ram_gb()
    free_disk_gb = _read_free_disk_gb()
    cpu_brand = _read_cpu_brand()
    if is_apple_silicon:
        gpu_name: str | None = cpu_brand
        gpu_vram_gb: float | None = None
        detected_backend = "metal"
    elif sys_name == "linux":
        gpu_name, gpu_vram_gb, detected_backend = _cached_linux_gpu_info()
    else:
        gpu_name, gpu_vram_gb, detected_backend = None, None, "none"
    rec = recommend_for_hardware(
        is_apple_silicon=is_apple_silicon,
        ram_gb=ram_gb,
        gpu_vram_gb=gpu_vram_gb,
        gpu_backend=detected_backend,
    )
    effective_gpu_backend = detected_backend if rec["gpu_accelerated"] else "none"
    return {
        "platform": sys_name,
        "arch": arch,
        "cpu_brand": cpu_brand,
        "is_apple_silicon": is_apple_silicon,
        "gpu_name": gpu_name,
        "gpu_vram_gb": gpu_vram_gb,
        "gpu_backend": effective_gpu_backend,
        "ram_gb": ram_gb,
        "free_disk_gb": free_disk_gb,
        "ollama_installed": detect_ollama_installed(),
        **rec,
    }
