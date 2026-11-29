"""
SERPENT LAB - dyrosaurid hide maps for the procedural skinned body (src/sim/croc_body.ts)

  public/tex/croc_hide.png  2048 x 1024  body atlas: u = s / BODY_LEN (spine metres behind the occiput),
                                         v = around the ring (0 dorsal midline -> 0.5 belly -> 1 dorsal)
  public/tex/croc_limb.png   512 x 512   tileable limb / foot scales covering 0.24 m x 0.24 m

Channels (linear): R height (+-4 mm about 0.5), G tone, B cavity / groove, A pigment (dark crossbands, blotches).
Features are laid out in metres on the rest-pose surface (arc length around the ring), so scale sizes stay true
whatever the cross-section does. File row 0 = v 0 (loaded with flipY = false).

Matches E1 (docs/art/frames/E1.jpg): keeled pitted dorsal osteoderm rows, 2 + 2 big keeled nuchal plates, pebbly
flanks with lateral tubercle rows, cream rectangular belly scutes, tail whorls under a double -> single crest,
dark crossbands strongest on the tail.

Run: python3 tools/gen_croc_hide.py
"""
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
TEX = os.path.join(ROOT, "public", "tex")
H_RANGE = 0.004

# ---- keep in sync with src/sim/croc_body.ts
BODY_LEN = 3.9
S_SHOULDER, S_HIP = 0.45, 1.95
W_TAB = [(0, 0.19), (0.3, 0.265), (0.55, 0.33), (1.1, 0.385), (1.6, 0.36), (1.9, 0.3), (2.2, 0.215), (2.8, 0.13), (3.4, 0.065), (3.9, 0.018)]
H_TAB = [(0, 0.132), (0.3, 0.185), (0.55, 0.235), (1.1, 0.275), (1.6, 0.27), (1.9, 0.24), (2.2, 0.205), (2.8, 0.15), (3.4, 0.09), (3.9, 0.03)]


def sstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def lerp_table(tab, s):
    s = np.asarray(s, dtype=np.float64)
    out = np.full_like(s, tab[-1][1])
    for i in range(len(tab) - 1, 0, -1):
        s0, v0 = tab[i - 1]
        s1, v1 = tab[i]
        f = np.clip((s - s0) / (s1 - s0), 0, 1)
        g = f * f * (3 - 2 * f)
        out = np.where(s <= s1, v0 + (v1 - v0) * g, out)
    return np.where(s <= tab[0][0], tab[0][1], out)


def hash2(ix, iy, seed):
    n = np.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123
    return n - np.floor(n)


def vnoise(x, y, seed=0.0):
    ix, iy = np.floor(x), np.floor(y)
    fx, fy = x - ix, y - iy
    ux, uy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a, b = hash2(ix, iy, seed), hash2(ix + 1, iy, seed)
    c, d = hash2(ix, iy + 1, seed), hash2(ix + 1, iy + 1, seed)
    return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy


def fbm(x, y, oct=4, seed=0.0):
    t, a, f = 0.0, 0.5, 1.0
    for k in range(oct):
        t = t + a * vnoise(x * f, y * f, seed + k * 7.1)
        a *= 0.5
        f *= 2.03
    return t


def voronoi2(x, y, cell, seed, jitter=0.85, period=None):
    """F1, F2 (metres), nearest-cell random, nearest-cell centre offset (dx, dy in metres)."""
    qx, qy = x / cell, y / cell
    bx, by = np.floor(qx), np.floor(qy)
    f1 = np.full(qx.shape, 1e9)
    f2 = np.full(qx.shape, 1e9)
    rid = np.zeros(qx.shape)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            cx, cy = bx + dx, by + dy
            hx, hy = (np.mod(cx, period[0]), np.mod(cy, period[1])) if period else (cx, cy)
            px = cx + 0.5 + (hash2(hx, hy, seed + 1) - 0.5) * jitter
            py = cy + 0.5 + (hash2(hx, hy, seed + 2) - 0.5) * jitter
            d = np.hypot(px - qx, py - qy)
            closer = d < f1
            f2 = np.where(closer, f1, np.minimum(f2, d))
            rid = np.where(closer, hash2(hx, hy, seed + 9), rid)
            f1 = np.where(closer, d, f1)
    return f1 * cell, f2 * cell, rid


def ring_arc(s, nth):
    """Rest-pose ring of croc_body.ts at spine arc s: returns arc length (m) from the dorsal midline per angle."""
    th = np.arange(nth + 1) / nth * 2 * np.pi
    w, h = lerp_table(W_TAB, s), lerp_table(H_TAB, s)
    tailU = sstep(S_HIP, BODY_LEN, s)
    ct, sn = np.cos(th), np.sin(th)
    y = np.where(ct >= 0, h * np.abs(ct) ** 0.85, -h * np.abs(ct) ** 0.55 * 0.92)
    x = -w * np.sign(sn) * np.abs(sn) ** 0.8 * (1 - 0.35 * tailU)
    seg = np.hypot(np.diff(x), np.diff(y))
    c = np.concatenate([[0.0], np.cumsum(seg)])
    return c[:-1], c[-1]


def body_map(W=2048, H=1024):
    s = (np.arange(W) + 0.5) / W * BODY_LEN
    C = np.zeros((H, W))
    P = np.zeros(W)
    for i, si in enumerate(s):
        c, per = ring_arc(si, H)
        C[:, i] = c
        P[i] = per
    S = np.broadcast_to(s, (H, W)).copy()
    cd = np.minimum(C, P - C)                # distance from the dorsal midline (m)
    side = np.where(C < P / 2, -1.0, 1.0)
    cb = P / 2 - cd                          # distance from the belly midline (m)
    tailU = sstep(S_HIP, BODY_LEN, S)
    trunk = 1 - sstep(S_HIP + 0.1, S_HIP + 0.4, S)
    # domain warp for every scale lattice: grooves wobble, rows vary in length, nothing reads as a ruled grid
    # (walk mode puts the eye 1 m from the croc; the plain mod() lattices read as graph paper)
    wS = fbm(S * 7.0, C * 7.0, 3, 61.0) - 0.5
    wC = fbm(S * 7.0 + 11.3, C * 7.0 + 3.7, 3, 67.0) - 0.5
    wear = fbm(S * 70.0, C * 70.0, 3, 71.0) - 0.5

    # ---------------- dorsal osteoderm shield (trunk) + nuchal plates
    shieldW = (0.075 + 0.17 * sstep(0.25, 0.7, S)) * trunk + 0.07 * (1 - trunk)
    inShield = sstep(shieldW + 0.012, shieldW - 0.012, cd) * sstep(0.08, 0.16, S)
    Ls, Lc = 0.082, 0.056
    rs = (S - 0.40) / Ls + wS * 0.30
    rc = cd / Lc + wC * 0.22
    fy = np.mod(rs, 1.0) - 0.5
    fx = np.mod(rc, 1.0) - 0.5
    rid = hash2(np.floor(rs), np.floor(rc) * side, 3.0)
    plate = sstep(0.5, 0.40, np.maximum(np.abs(fx) * 1.04, np.abs(fy)) + (rid - 0.5) * 0.06)
    keel = sstep(0.16, 0.0, np.abs(fx)) * sstep(-0.45, 0.3, fy)    # keel rises toward the rear of each plate
    f1p, f2p, _ = voronoi2(S, C, 0.0045, 41.0)
    pits = 1 - sstep(0.0, 0.0024, f1p)
    h_os = plate * (0.0012 + 0.0016 * keel) - 0.0014 * (1 - plate) - 0.0004 * pits * plate
    # nuchal: two transverse pairs of big keeled plates behind the head
    nz = sstep(0.12, 0.16, S) * (1 - sstep(0.40, 0.44, S))
    ns = (S - 0.13) / 0.14
    nfy = np.mod(ns, 1.0) - 0.5
    nfx = np.abs(cd - 0.045) / 0.075 - 0.0
    nplate = sstep(0.55, 0.42, np.maximum(nfx, np.abs(nfy) * 1.05)) * (cd < 0.12)
    nkeel = sstep(0.25, 0.0, nfx) * sstep(-0.4, 0.3, nfy)
    h_nu = nplate * (0.0016 + 0.0024 * nkeel) - 0.0016 * (1 - nplate)
    use_nu = nz * (cd < 0.13)
    h_dors = np.where(use_nu > 0.5, h_nu, h_os)
    plate_m = np.where(use_nu > 0.5, nplate, plate)

    # ---------------- flanks: pebbles + lateral tubercle rows
    f1, f2, r1 = voronoi2(S, C, 0.016, 7.0, 0.9)
    peb = 1 - (f1 / 0.0105) ** 2
    groove_f = 1 - sstep(0.0006, 0.0022, f2 - f1)
    tz = np.abs(np.mod((cd - shieldW - 0.03) / 0.05, 1.0) - 0.5)
    t1, t2, tr = voronoi2(S, C, 0.042, 13.0, 0.7)
    tub = sstep(0.016, 0.004, t1) * (tr > 0.45) * sstep(shieldW + 0.0, shieldW + 0.03, cd) * (cd < shieldW + 0.16) * trunk
    h_fl = 0.0011 * np.clip(peb, 0, 1) - 0.0012 * groove_f + 0.0026 * tub

    # ---------------- belly: transverse rows of rectangular scutes
    bs = S / (0.044 + 0.012 * (1 - trunk)) + wS * 0.45
    bc = cb / 0.036 + wC * 0.35 + 0.18 * np.sin(S * 23.0)
    bfy = np.abs(np.mod(bs, 1.0) - 0.5)
    bfx = np.abs(np.mod(bc + 0.5, 1.0) - 0.5)
    bgroove = np.maximum(sstep(0.42, 0.5, bfy), sstep(0.40, 0.5, bfx) * 0.8)
    h_be = 0.0005 * (1 - bfy * 2) - 0.0010 * bgroove
    bellyW = (0.13 + 0.06 * sstep(0.2, 0.8, S)) * trunk + 0.05 * (1 - trunk) * (1 - tailU * 0.6)
    inBelly = sstep(bellyW + 0.02, bellyW - 0.01, cb)

    # ---------------- tail whorls (rings of rectangular scales)
    tLs = 0.072 - 0.026 * tailU
    ts_ = (S - S_HIP) / tLs + wS * 0.42 + 0.12 * np.sin(cd * 31.0 + S * 3.0)
    tc = cd / (0.048 - 0.02 * tailU) + wC * 0.40
    row = np.floor(ts_)
    tc = tc + 0.5 * np.mod(row, 2) + (hash2(row, row * 0.0, 83.0) - 0.5) * 0.6   # each whorl offset differently
    tfy = np.abs(np.mod(ts_, 1.0) - 0.5)
    tfx = np.abs(np.mod(tc, 1.0) - 0.5)
    tid = hash2(row, np.floor(tc), 89.0)
    gw = 0.40 + 0.06 * (tid - 0.5)                                       # groove width varies per scale
    tgroove = np.maximum(sstep(gw, 0.5, tfy), sstep(gw - 0.02, 0.5, tfx) * (0.55 + 0.3 * tid))
    tkeel = sstep(0.15, 0.0, tfx) * sstep(0.3, 0.0, cd / 0.1)
    h_ta = (0.0005 + 0.0004 * tid) * (1 - tfy * 2) - 0.0012 * tgroove + 0.0008 * tkeel

    # ---------------- blend regions
    inTail = sstep(S_HIP + 0.1, S_HIP + 0.35, S)
    h_body = h_fl * (1 - inShield) + h_dors * inShield
    h_body = h_body * (1 - inBelly) + h_be * inBelly
    h = h_body * (1 - inTail) + (h_ta * (1 - inBelly) + h_be * inBelly) * inTail
    h = h + 0.00035 * wear                                                # weathered, scuffed keratin
    cav = np.clip(((1 - plate_m) * inShield + groove_f * (1 - inShield)) * (1 - inBelly) + bgroove * inBelly, 0, 1)
    cav = cav * (1 - inTail) + np.clip(tgroove, 0, 1) * inTail
    tone = np.clip(0.55 * np.where(inShield > 0.5, rid, r1) + 0.45 * fbm(S * 14, C * 14, 3, 5.0), 0, 1)
    tone = tone * (1 - inTail) + np.clip(0.5 * tid + 0.5 * fbm(S * 14, C * 14, 3, 5.0), 0, 1) * inTail
    tone = np.clip(tone + 0.25 * wear, 0, 1)
    # pigment: dark crossbands (tail strongest, trunk faint saddles) + irregular flank blotches
    bandN = fbm(S * 3.0, C * 6.0, 3, 17.0)
    bands = sstep(0.42, 0.72, np.sin(S * 8.2 + bandN * 3.2) * 0.5 + 0.5)
    bands = bands * (0.35 + 0.65 * sstep(1.5, 2.4, S)) * (1 - inBelly * 0.85)
    blot = sstep(0.58, 0.72, fbm(S * 9.0, C * 9.0, 4, 23.0)) * (1 - inShield) * (1 - inBelly)
    pig = np.clip(np.maximum(bands, blot * 0.8), 0, 1)
    return np.stack([np.clip(h / H_RANGE * 0.5 + 0.5, 0, 1), tone, cav, pig], -1)


def limb_map(N=512, size=0.24):
    g = (np.arange(N) + 0.5) / N * size
    X, Y = np.meshgrid(g, g)
    # limb scales big enough to read at walking distance (~2 cm domed scales, bold grooves, a scatter of larger
    # scutes, mottled tone): the old 12 mm / 1 mm pebbles vanished into smooth grey tubes beyond arm's length
    cell = 0.02
    per = (int(round(size / cell)), int(round(size / cell)))
    f1, f2, r = voronoi2(X, Y, size / per[0], 31.0, 0.85, period=per)
    peb = 1 - (f1 / (size / per[0] * 0.62)) ** 2
    groove = 1 - sstep(0.0008, 0.0028, f2 - f1)
    c2 = size / 6
    g1, g2, r2 = voronoi2(X, Y, c2, 37.0, 0.7, period=(6, 6))
    big = sstep(0.02, 0.008, g1) * (r2 > 0.45)
    h = 0.0017 * np.clip(peb, 0, 1) - 0.0016 * groove + 0.0016 * big
    tone = np.clip(0.65 * r + 0.35 * r2, 0, 1)
    pig = np.clip(sstep(0.5, 0.75, r2) * 0.55 + sstep(0.62, 0.85, r) * 0.35, 0, 1)
    return np.stack([np.clip(h / H_RANGE * 0.5 + 0.5, 0, 1), tone, np.clip(groove, 0, 1), pig], -1)


def save(arr, name):
    img = Image.fromarray((np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
    p = os.path.join(TEX, name)
    img.save(p, optimize=True)
    print("wrote", p, arr.shape)


if __name__ == "__main__":
    save(body_map(), "croc_hide.png")
    save(limb_map(), "croc_limb.png")
    sys.exit(0)
