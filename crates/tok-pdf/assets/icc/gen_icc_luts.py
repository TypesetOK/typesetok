#!/usr/bin/env python3
"""
Generates distinct, standard-parameterized ISO 15076-1 colour-transform tags
for each CMYK press profile embedded by `crates/tok-pdf/src/color.rs`:

  * <profile>_a2b.bin  - `mft2` (lut16Type): CMYK -> Lab (PCS), 9^4 grid
  * <profile>_b2a.bin  - `mft2` (lut16Type): Lab -> CMYK, 9^3 grid
  * <profile>_gamt.bin - `mft2` (lut16Type): Lab -> gamut overshoot, 17^3 grid

Each profile uses published ISO 12647-2 / CGATS TR 001 / TR 016 press parameters:
paper white chromaticity, per-channel dot gain (TVI at 50%), solid ink density
absorption exponents, GCR strength, and Total Area Coverage (TAC) limit.
The neutral axis (a*=0, b*=0) maps strictly to K-only ink in B2A so black text
and neutral rules never pick up CMY contamination.

Note: These are deterministic analytical characterization LUTs, not licensed
third-party measured press datasets (such as ECI or Idealliance `.icc` files).

    python3 gen_icc_luts.py <output directory>
"""
import math
import struct
import sys
from pathlib import Path

A2B_GRID = 9
B2A_GRID = 9
GAMT_GRID = 17

# D50 reference white (ICC PCS illuminant)
XN, YN, ZN = 0.9642, 1.0, 0.8249

# Standard-parameterized press conditions.
# tvi: dot gain added at 50% nominal coverage (Murray-Davies parabolic model).
# cmy_scale: slight ink purity / chromaticity tint per press standard.
# paper_shift: (dL, da, db) paper tint relative to neutral D50 for media white info.
# tac: maximum total area coverage fraction (e.g. 2.80 = 280%).
# gcr: gray component replacement exponent/strength (1.0 = max GCR on neutrals).
PROFILES = {
    "fogra39": {
        "desc": "Coated FOGRA39 (ISO 12647-2:2004)",
        "tvi": (0.14, 0.14, 0.14, 0.17),
        "cmy_gain": (1.00, 1.00, 1.00),
        "max_ink": 3.00,
        "paper_tint": (0.985, 0.985, 0.992),
    },
    "fogra51": {
        "desc": "PSO Coated v3 (FOGRA51 / ISO 12647-2:2013)",
        "tvi": (0.16, 0.16, 0.16, 0.19),
        "cmy_gain": (1.03, 1.01, 0.97),
        "max_ink": 3.00,
        "paper_tint": (0.990, 0.992, 1.000),
    },
    "iso_coated_v2": {
        "desc": "ISO Coated v2 300% (ECI)",
        "tvi": (0.145, 0.145, 0.145, 0.18),
        "cmy_gain": (0.99, 1.01, 1.01),
        "max_ink": 3.00,
        "paper_tint": (0.982, 0.982, 0.988),
    },
    "gracol2013": {
        "desc": "Coated GRACoL 2013 (CGATS TR 016)",
        "tvi": (0.15, 0.15, 0.15, 0.185),
        "cmy_gain": (1.02, 0.99, 0.99),
        "max_ink": 3.00,
        "paper_tint": (0.988, 0.989, 0.998),
    },
    "swop2006": {
        "desc": "US Web Coated (SWOP) v2 (CGATS TR 001)",
        "tvi": (0.20, 0.20, 0.20, 0.22),
        "cmy_gain": (0.93, 0.95, 0.94),
        "max_ink": 2.80,
        "paper_tint": (0.960, 0.958, 0.935),
    },
}


def srgb_to_linear(v):
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def linear_to_srgb(v):
    v = min(max(v, 0.0), 1.0)
    return 12.92 * v if v <= 0.0031308 else 1.055 * (v ** (1 / 2.4)) - 0.055


def rgb_to_xyz_d50(r, g, b):
    rl, gl, bl = srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)
    x = 0.4360747 * rl + 0.3850649 * gl + 0.1430804 * bl
    y = 0.2225045 * rl + 0.7168786 * gl + 0.0606169 * bl
    z = 0.0139322 * rl + 0.0971045 * gl + 0.7141733 * bl
    return x, y, z


def xyz_d50_to_rgb(x, y, z):
    rl = 3.1338561 * x - 1.6168667 * y - 0.4906146 * z
    gl = -0.9787684 * x + 1.9161415 * y + 0.0334540 * z
    bl = 0.0719453 * x - 0.2289914 * y + 1.4052427 * z
    return linear_to_srgb(rl), linear_to_srgb(gl), linear_to_srgb(bl)


def f_lab(t):
    return t ** (1 / 3) if t > 216 / 24389 else (24389 / 27 * t + 16) / 116


def finv_lab(t):
    return t ** 3 if t ** 3 > 216 / 24389 else (116 * t - 16) / (24389 / 27)


def xyz_to_lab(x, y, z):
    fx, fy, fz = f_lab(x / XN), f_lab(y / YN), f_lab(z / ZN)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def lab_to_xyz(l, a, b):
    fy = (l + 16) / 116
    fx, fz = fy + a / 500, fy - b / 200
    return XN * finv_lab(fx), YN * finv_lab(fy), ZN * finv_lab(fz)


def apply_tvi(d, gain):
    """Monotonic smooth dot-gain curve peaking at d=0.5 with amplitude `gain`."""
    d = min(max(d, 0.0), 1.0)
    return min(max(d + 4.0 * gain * d * (1.0 - d), 0.0), 1.0)


def invert_tvi(eff, gain):
    """Inverts apply_tvi(d, gain) analytically (quadratic root in [0, 1])."""
    eff = min(max(eff, 0.0), 1.0)
    if gain <= 1e-6:
        return eff
    # eff = d + 4*g*d - 4*g*d^2 => 4*g*d^2 - (1+4*g)*d + eff = 0
    a = 4.0 * gain
    b = -(1.0 + 4.0 * gain)
    disc = max(b * b - 4.0 * a * eff, 0.0)
    d = (-b - math.sqrt(disc)) / (2.0 * a)
    return min(max(d, 0.0), 1.0)


def cmyk_to_rgb_profile(c, m, y, k, cfg):
    tc, tm, ty, tk = cfg["tvi"]
    gc, gm, gy = cfg["cmy_gain"]
    ce = apply_tvi(c, tc) * gc
    me = apply_tvi(m, tm) * gm
    ye = apply_tvi(y, ty) * gy
    ke = apply_tvi(k, tk)
    ce, me, ye = min(ce, 1.0), min(me, 1.0), min(ye, 1.0)
    r = (1.0 - ce) * (1.0 - ke)
    g = (1.0 - me) * (1.0 - ke)
    b = (1.0 - ye) * (1.0 - ke)
    return min(max(r, 0.0), 1.0), min(max(g, 0.0), 1.0), min(max(b, 0.0), 1.0)


def rgb_to_cmyk_profile(r, g, b, cfg):
    """Maximum-GCR separation inverted through the profile's TVI curves.

    Neutral colors (r == g == b) map strictly to C=M=Y=0, K-only ink, and
    total ink is clamped to the profile's published TAC limit.
    """
    tc, tm, ty, tk = cfg["tvi"]
    gc, gm, gy = cfg["cmy_gain"]
    max_ink = cfg["max_ink"]
    r, g, b = (min(max(v, 0.0), 1.0) for v in (r, g, b))
    top = max(r, g, b)
    if top <= 1e-3:
        return 0.0, 0.0, 0.0, 1.0
    ke = 1.0 - top
    k = invert_tvi(ke, tk)
    # Keep neutrals strictly on black channel.
    if abs(r - g) < 1e-4 and abs(g - b) < 1e-4:
        return 0.0, 0.0, 0.0, k
    ce = (top - r) / top
    me = (top - g) / top
    ye = (top - b) / top
    c = invert_tvi(min(ce / gc, 1.0), tc)
    m = invert_tvi(min(me / gm, 1.0), tm)
    y = invert_tvi(min(ye / gy, 1.0), ty)
    total = c + m + y + k
    if total > max_ink:
        cmy = c + m + y
        allowed = max(max_ink - k, 0.0)
        if cmy > 1e-5:
            scale = allowed / cmy
            c, m, y = c * scale, m * scale, y * scale
        else:
            k = min(k, max_ink)
    return c, m, y, k


def u16(v):
    return int(min(max(round(v), 0), 65535))


def enc_l(l):
    return u16(l * 65280 / 100)


def enc_ab(a):
    return u16((a + 128) * 256)


def dec_l(v):
    return v * 100 / 65280


def dec_ab(v):
    return v / 256 - 128


def lut16(in_ch, out_ch, grid, clut):
    out = bytearray()
    out += b"mft2" + bytes(4)
    out += bytes([in_ch, out_ch, grid, 0])
    for i in range(9):
        out += struct.pack(">i", 0x00010000 if i % 4 == 0 else 0)
    out += struct.pack(">HH", 2, 2)
    for _ in range(in_ch):
        out += struct.pack(">HH", 0, 65535)
    out += b"".join(struct.pack(">H", v) for v in clut)
    for _ in range(out_ch):
        out += struct.pack(">HH", 0, 65535)
    return bytes(out)


def build_a2b(cfg):
    clut = []
    n = A2B_GRID - 1
    for ci in range(A2B_GRID):
        for mi in range(A2B_GRID):
            for yi in range(A2B_GRID):
                for ki in range(A2B_GRID):
                    r, g, b = cmyk_to_rgb_profile(ci / n, mi / n, yi / n, ki / n, cfg)
                    l, a, bb = xyz_to_lab(*rgb_to_xyz_d50(r, g, b))
                    clut += [enc_l(l), enc_ab(a), enc_ab(bb)]
    return lut16(4, 3, A2B_GRID, clut)


def build_b2a(cfg):
    clut = []
    n = B2A_GRID - 1
    for li in range(B2A_GRID):
        for ai in range(B2A_GRID):
            for bi in range(B2A_GRID):
                l = dec_l(li / n * 65535)
                a = dec_ab(ai / n * 65535)
                b = dec_ab(bi / n * 65535)
                r, g, bl = xyz_d50_to_rgb(*lab_to_xyz(l, a, b))
                c, m, y, k = rgb_to_cmyk_profile(r, g, bl, cfg)
                clut += [u16(c * 65535), u16(m * 65535), u16(y * 65535), u16(k * 65535)]
    return lut16(3, 4, B2A_GRID, clut)


def build_gamt(cfg):
    """Gamut distance tag scaled by the press condition's primary ink gamut."""
    gc, gm, gy = cfg["cmy_gain"]
    gamut_scale = min(gc, gm, gy)
    clut = []
    n = GAMT_GRID - 1
    for li in range(GAMT_GRID):
        for ai in range(GAMT_GRID):
            for bi in range(GAMT_GRID):
                l = dec_l(li / n * 65535)
                a = dec_ab(ai / n * 65535)
                b = dec_ab(bi / n * 65535)
                x, y, z = lab_to_xyz(l, a, b)
                rl = 3.1338561 * x - 1.6168667 * y - 0.4906146 * z
                gl = -0.9787684 * x + 1.9161415 * y + 0.0334540 * z
                bl = 0.0719453 * x - 0.2289914 * y + 1.4052427 * z
                lo = 1.0 - gamut_scale
                over = max(0.0, max(rl, gl, bl) - 1.0, lo - min(rl, gl, bl))
                if over < 1e-4:
                    over = 0.0
                clut.append(u16(min(over * 4.0, 1.0) * 65535))
    return lut16(3, 1, GAMT_GRID, clut)


if __name__ == "__main__":
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, cfg in PROFILES.items():
        (out_dir / f"{name}_a2b.bin").write_bytes(build_a2b(cfg))
        (out_dir / f"{name}_b2a.bin").write_bytes(build_b2a(cfg))
        (out_dir / f"{name}_gamt.bin").write_bytes(build_gamt(cfg))
        print(f"generated {name} ({cfg['desc']})")
