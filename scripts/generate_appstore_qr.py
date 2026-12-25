#!/usr/bin/env python3
"""Generate a local static SVG QR code for the Corbase Sync App Store listing.

Stdlib-only ISO/IEC 18004 QR Code generator (Byte mode, ECC level M, versions 1-6).
Zero network requests and zero third-party dependencies.
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Sequence

DEFAULT_APP_ID = "6850810423"
DEFAULT_OUTPUT = Path("frontend/src/assets/corbase-sync-qr.svg")
QUIET_ZONE = 4

# (total_data_codewords, ec_codewords_per_block, num_blocks_g1, data_cw_g1, num_blocks_g2, data_cw_g2)
_VERSION_SPECS_M: dict[int, tuple[int, int, int, int, int, int]] = {
    1: (16, 10, 1, 16, 0, 0),
    2: (28, 16, 1, 28, 0, 0),
    3: (44, 26, 1, 44, 0, 0),
    4: (64, 18, 2, 32, 0, 0),
    5: (86, 24, 2, 43, 0, 0),
    6: (108, 16, 4, 27, 0, 0),
}

_ALIGNMENT_CENTERS: dict[int, tuple[int, ...]] = {
    1: (),
    2: (6, 18),
    3: (6, 22),
    4: (6, 26),
    5: (6, 30),
    6: (6, 34),
}

# Precompute GF(256) exp/log tables with primitive polynomial 0x11D
_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_x = 1
for _i in range(255):
    _GF_EXP[_i] = _x
    _GF_LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_generator_poly(degree: int) -> list[int]:
    g = [1]
    for i in range(degree):
        root = _GF_EXP[i]
        nxt = [0] * (len(g) + 1)
        for j, coef in enumerate(g):
            nxt[j] ^= coef
            nxt[j + 1] ^= _gf_mul(coef, root)
        g = nxt
    return g


def _rs_encode(data: Sequence[int], ec_len: int) -> list[int]:
    gen = _rs_generator_poly(ec_len)
    buf = list(data) + [0] * ec_len
    for i in range(len(data)):
        coef = buf[i]
        if coef != 0:
            for j in range(1, len(gen)):
                buf[i + j] ^= _gf_mul(gen[j], coef)
    return buf[len(data):]


def _select_version(payload_len: int) -> int:
    # Version 1-6 Byte mode: 4-bit mode + 8-bit count + 8*payload_len bits
    needed_bits = 4 + 8 + payload_len * 8
    for ver in range(1, 7):
        total_data_cw = _VERSION_SPECS_M[ver][0]
        if needed_bits <= total_data_cw * 8:
            return ver
    raise ValueError(f"Payload too long ({payload_len} bytes) for QR versions 1-6 ECC M")


def _encode_data_codewords(payload: bytes, version: int) -> list[int]:
    total_data_cw = _VERSION_SPECS_M[version][0]
    bits: list[int] = []

    def _push(val: int, width: int) -> None:
        for shift in range(width - 1, -1, -1):
            bits.append((val >> shift) & 1)

    _push(0b0100, 4)  # Byte mode
    _push(len(payload), 8)  # Character count (8 bits for versions 1-9)
    for b in payload:
        _push(b, 8)

    max_bits = total_data_cw * 8
    term_len = min(4, max_bits - len(bits))
    bits.extend([0] * term_len)
    while len(bits) % 8 != 0:
        bits.append(0)

    cws: list[int] = []
    for i in range(0, len(bits), 8):
        byte = 0
        for b in bits[i : i + 8]:
            byte = (byte << 1) | b
        cws.append(byte)

    pad_bytes = (0xEC, 0x11)
    idx = 0
    while len(cws) < total_data_cw:
        cws.append(pad_bytes[idx % 2])
        idx += 1
    return cws


def _interleave_codewords(data_cws: list[int], version: int) -> list[int]:
    _, ec_len, n_g1, cw_g1, n_g2, cw_g2 = _VERSION_SPECS_M[version]
    data_blocks: list[list[int]] = []
    ec_blocks: list[list[int]] = []
    pos = 0
    for _ in range(n_g1):
        blk = data_cws[pos : pos + cw_g1]
        pos += cw_g1
        data_blocks.append(blk)
        ec_blocks.append(_rs_encode(blk, ec_len))
    for _ in range(n_g2):
        blk = data_cws[pos : pos + cw_g2]
        pos += cw_g2
        data_blocks.append(blk)
        ec_blocks.append(_rs_encode(blk, ec_len))

    out: list[int] = []
    max_data_len = max(len(b) for b in data_blocks)
    for i in range(max_data_len):
        for blk in data_blocks:
            if i < len(blk):
                out.append(blk[i])
    for i in range(ec_len):
        for blk in ec_blocks:
            out.append(blk[i])
    return out


def _format_bits_m(mask_id: int) -> int:
    # ECC M indicator = 00
    data = (0b00 << 3) | mask_id
    rem = data << 10
    gen = 0x537
    for shift in range(14, 9, -1):
        if rem & (1 << shift):
            rem ^= gen << (shift - 10)
    return ((data << 10) | rem) ^ 0x5412


def _make_base_matrix(version: int) -> tuple[list[list[int]], list[list[bool]]]:
    size = 17 + 4 * version
    mat = [[0] * size for _ in range(size)]
    reserved = [[False] * size for _ in range(size)]

    def _set_func(r: int, c: int, val: int) -> None:
        mat[r][c] = val
        reserved[r][c] = True

    def _draw_finder(tr: int, tc: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = tr + dr, tc + dc
                if not (0 <= r < size and 0 <= c < size):
                    continue
                if 0 <= dr <= 6 and 0 <= dc <= 6:
                    on = (
                        dr in (0, 6)
                        or dc in (0, 6)
                        or (2 <= dr <= 4 and 2 <= dc <= 4)
                    )
                    _set_func(r, c, 1 if on else 0)
                else:
                    _set_func(r, c, 0)

    _draw_finder(0, 0)
    _draw_finder(0, size - 7)
    _draw_finder(size - 7, 0)

    # Alignment patterns
    centers = _ALIGNMENT_CENTERS[version]
    for cr in centers:
        for cc in centers:
            if reserved[cr][cc]:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    on = max(abs(dr), abs(dc)) in (0, 2)
                    _set_func(cr + dr, cc + dc, 1 if on else 0)

    # Timing patterns
    for i in range(8, size - 8):
        val = 1 if (i % 2 == 0) else 0
        if not reserved[6][i]:
            _set_func(6, i, val)
        if not reserved[i][6]:
            _set_func(i, 6, val)

    # Dark module
    _set_func(4 * version + 9, 8, 1)

    # Reserve format info areas
    for i in range(9):
        if i != 6:
            reserved[8][i] = True
            reserved[i][8] = True
    for i in range(8):
        reserved[8][size - 1 - i] = True
        reserved[size - 1 - i][8] = True

    return mat, reserved


def _place_data(mat: list[list[int]], reserved: list[list[bool]], codewords: list[int]) -> None:
    size = len(mat)
    bits: list[int] = []
    for cw in codewords:
        for shift in range(7, -1, -1):
            bits.append((cw >> shift) & 1)

    bit_idx = 0
    col = size - 1
    upward = True
    while col > 0:
        if col == 6:
            col -= 1
        row_iter = range(size - 1, -1, -1) if upward else range(size)
        for row in row_iter:
            for c in (col, col - 1):
                if not reserved[row][c]:
                    if bit_idx < len(bits):
                        mat[row][c] = bits[bit_idx]
                        bit_idx += 1
                    else:
                        mat[row][c] = 0
        upward = not upward
        col -= 2


def _mask_predicate(mask_id: int, r: int, c: int) -> bool:
    if mask_id == 0:
        return (r + c) % 2 == 0
    if mask_id == 1:
        return r % 2 == 0
    if mask_id == 2:
        return c % 3 == 0
    if mask_id == 3:
        return (r + c) % 3 == 0
    if mask_id == 4:
        return ((r // 2) + (c // 3)) % 2 == 0
    if mask_id == 5:
        return ((r * c) % 2) + ((r * c) % 3) == 0
    if mask_id == 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
    if mask_id == 7:
        return (((r + c) % 2) + ((r * c) % 3)) % 2 == 0
    raise ValueError(mask_id)


def _apply_format_bits(mat: list[list[int]], mask_id: int) -> None:
    size = len(mat)
    fmt = _format_bits_m(mask_id)
    bits = [(fmt >> i) & 1 for i in range(15)]

    # Top-left copy (LSB index 0 at (8,0)..? ISO: MSB index 14 at (8,0) / (size-1,8))
    # Map bit i (0=LSB, 14=MSB) per ISO/IEC 18004 Fig. 25
    # Around top-left finder
    tl_row_cols = [
        (8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8),
        (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8),
    ]
    for idx, (r, c) in enumerate(tl_row_cols):
        mat[r][c] = bits[14 - idx]

    # Bottom-left vertical + top-right horizontal copy
    other_coords = [
        (size - 1, 8), (size - 2, 8), (size - 3, 8), (size - 4, 8),
        (size - 5, 8), (size - 6, 8), (size - 7, 8),
        (8, size - 8), (8, size - 7), (8, size - 6), (8, size - 5),
        (8, size - 4), (8, size - 3), (8, size - 2), (8, size - 1),
    ]
    for idx, (r, c) in enumerate(other_coords):
        mat[r][c] = bits[14 - idx]


def _penalty_score(mat: list[list[int]]) -> int:
    size = len(mat)
    score = 0

    # Rule 1: 5+ same color in a row/col
    for r in range(size):
        run = 1
        for c in range(1, size):
            if mat[r][c] == mat[r][c - 1]:
                run += 1
            else:
                if run >= 5:
                    score += 3 + (run - 5)
                run = 1
        if run >= 5:
            score += 3 + (run - 5)

    for c in range(size):
        run = 1
        for r in range(1, size):
            if mat[r][c] == mat[r - 1][c]:
                run += 1
            else:
                if run >= 5:
                    score += 3 + (run - 5)
                run = 1
        if run >= 5:
            score += 3 + (run - 5)

    # Rule 2: 2x2 blocks
    for r in range(size - 1):
        for c in range(size - 1):
            v = mat[r][c]
            if mat[r][c + 1] == v and mat[r + 1][c] == v and mat[r + 1][c + 1] == v:
                score += 3

    # Rule 3: finder-like 1:1:3:1:1 with 4 light modules on either side
    p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0]
    p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1]
    for r in range(size):
        row = mat[r]
        for c in range(size - 10):
            seg = row[c : c + 11]
            if seg == p1 or seg == p2:
                score += 40
    for c in range(size):
        for r in range(size - 10):
            seg = [mat[r + k][c] for k in range(11)]
            if seg == p1 or seg == p2:
                score += 40

    # Rule 4: dark ratio deviation from 50%
    dark = sum(sum(row) for row in mat)
    total = size * size
    pct = (dark * 100.0) / total
    k = int(abs(pct - 50.0) // 5)
    score += k * 10
    return score


def build_qr_matrix(text: str) -> list[list[int]]:
    payload = text.encode("utf-8")
    version = _select_version(len(payload))
    data_cws = _encode_data_codewords(payload, version)
    final_cws = _interleave_codewords(data_cws, version)

    base_mat, reserved = _make_base_matrix(version)
    _place_data(base_mat, reserved, final_cws)

    size = len(base_mat)
    best_mat: list[list[int]] | None = None
    best_score: int | None = None

    for mask_id in range(8):
        cand = [row[:] for row in base_mat]
        for r in range(size):
            for c in range(size):
                if not reserved[r][c] and _mask_predicate(mask_id, r, c):
                    cand[r][c] ^= 1
        _apply_format_bits(cand, mask_id)
        sc = _penalty_score(cand)
        if best_score is None or sc < best_score:
            best_score = sc
            best_mat = cand

    assert best_mat is not None
    return best_mat


def render_svg(matrix: list[list[int]], quiet_zone: int = QUIET_ZONE) -> str:
    size = len(matrix)
    vb = size + 2 * quiet_zone
    # Merge horizontal dark runs into compact path commands
    parts: list[str] = []
    for r, row in enumerate(matrix):
        y = r + quiet_zone
        c = 0
        while c < size:
            if row[c]:
                start = c
                while c < size and row[c]:
                    c += 1
                width = c - start
                parts.append(f"M{start + quiet_zone} {y}h{width}v1h-{width}z")
            else:
                c += 1
    d = "".join(parts)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vb} {vb}" '
        f'width="{vb}" height="{vb}" shape-rendering="crispEdges">'
        f'<rect width="{vb}" height="{vb}" fill="#ffffff"/>'
        f'<path d="{d}" fill="#09090c"/>'
        f"</svg>\n"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate local App Store QR SVG for Corbase Sync.")
    parser.add_argument("--app-id", default=DEFAULT_APP_ID, help="Apple App Store numeric ID")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Output SVG file path")
    args = parser.parse_args()

    app_id = args.app_id.strip()
    if not app_id.isdigit():
        raise SystemExit(f"Invalid App ID: {app_id!r} (expected digits only)")

    url = f"https://apps.apple.com/app/id{app_id}"
    matrix = build_qr_matrix(url)
    svg = render_svg(matrix)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(svg, encoding="utf-8")
    print(f"Generated {args.output} ({len(svg)} bytes, {len(matrix)}x{len(matrix)} modules) -> {url}")


if __name__ == "__main__":
    main()
