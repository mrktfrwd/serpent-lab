"""
SERPENT LAB — 2K Botanical Foliage Atlas Baker (Micro + Macro Realism Overhaul)
Generates matched 2048x2048 sRGB RGBA Albedo + Linear Tangent-Space Normal Maps into public/tex/:
  1. conifer_bough_atlas.png / conifer_bough_nor.png (2x2 grid = 4 Metasequoia / Bald-Cypress feathery bough sprays)
  2. broadleaf_bough_atlas.png / broadleaf_bough_nor.png (2x2 grid = 4 Paleocene cloud-forest laurel/canopy leaf sprays)
  3. fern_atlas.png / fern_nor.png (2048x2048 upgraded bipinnate Cyathea / Blechnum fern frond)

Every atlas uses:
  - True botanical branch-to-shoot hierarchy (woody stem rooted at cell v=0, growing outward to v=1)
  - Z-buffered multi-layer overlapping foliage (dark deep inner sprays -> mid foliage -> sunlit tips)
  - Analytic per-leaf / per-needle 3D curvature & tilt normals
  - 24px alpha-edge RGB & normal dilation so GPU mipmaps (2048 -> 16px) stay 100% fringe-free at 200m aerial range!

Run: python3 tools/gen_foliage_atlases.py
"""
import math
import os
import time
import numpy as np
from PIL import Image

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
TEX_DIR = os.path.join(ROOT_DIR, "public", "tex")
os.makedirs(TEX_DIR, exist_ok=True)


def smoothstep(e0, e1, x):
    d = e1 - e0
    if np.ndim(d) == 0 and abs(float(d)) < 1e-7:
        return np.where(x >= e1, 1.0, 0.0).astype(np.float32)
    t = np.clip((x - e0) / np.where(np.abs(d) < 1e-7, 1e-7, d), 0.0, 1.0)
    return (t * t * (3.0 - 2.0 * t)).astype(np.float32)


def hash2(ix, iy, seed=0.0):
    n = np.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123
    return (n - np.floor(n)).astype(np.float32)


def vnoise(x, y, seed=0.0):
    ix, iy = np.floor(x), np.floor(y)
    fx, fy = x - ix, y - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    a = hash2(ix, iy, seed)
    b = hash2(ix + 1.0, iy, seed)
    c = hash2(ix, iy + 1.0, seed)
    d = hash2(ix + 1.0, iy + 1.0, seed)
    return (a * (1.0 - ux) + b * ux) * (1.0 - uy) + (c * (1.0 - ux) + d * ux) * uy


def fbm2(x, y, octaves=3, seed=0.0):
    amp, freq = 0.5, 1.0
    acc = np.zeros_like(x, dtype=np.float32)
    for o in range(octaves):
        acc += amp * vnoise(x * freq, y * freq, seed + o * 13.7)
        freq *= 2.03
        amp *= 0.5
    return acc


def dilate_edges(rgb, nrm, alpha, iters=28):
    """Bleed opaque leaf RGB & tangent normals outward into transparent pixels so mipmaps never darken."""
    H, W = alpha.shape
    mask = alpha > 0.15
    out_rgb = rgb.copy()
    out_nrm = nrm.copy()
    # Set unmasked normals to neutral up first
    out_nrm[~mask] = np.array([0.0, 0.0, 1.0], dtype=np.float32)
    cur_mask = mask.copy()
    for _ in range(iters):
        if cur_mask.all():
            break
        # 4-neighbor + diagonal weighted dilation via shifted views
        acc_rgb = np.zeros_like(out_rgb)
        acc_nrm = np.zeros_like(out_nrm)
        acc_w = np.zeros((H, W), dtype=np.float32)
        for dy, dx, wt in ((-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0),
                           (-1, -1, 0.6), (-1, 1, 0.6), (1, -1, 0.6), (1, 1, 0.6)):
            sy0, sy1 = max(0, -dy), H - max(0, dy)
            sx0, sx1 = max(0, -dx), W - max(0, dx)
            ty0, ty1 = max(0, dy), H - max(0, -dy)
            tx0, tx1 = max(0, dx), W - max(0, -dx)
            m = cur_mask[sy0:sy1, sx0:sx1]
            mw = m.astype(np.float32) * wt
            acc_rgb[ty0:ty1, tx0:tx1] += out_rgb[sy0:sy1, sx0:sx1] * mw[:, :, None]
            acc_nrm[ty0:ty1, tx0:tx1] += out_nrm[sy0:sy1, sx0:sx1] * mw[:, :, None]
            acc_w[ty0:ty1, tx0:tx1] += mw
        fill = (~cur_mask) & (acc_w > 1e-4)
        if not fill.any():
            break
        inv = 1.0 / np.maximum(acc_w[fill], 1e-4)[:, None]
        out_rgb[fill] = acc_rgb[fill] * inv
        n_fill = acc_nrm[fill] * inv
        nl = np.sqrt(np.sum(n_fill * n_fill, axis=-1, keepdims=True) + 1e-8)
        out_nrm[fill] = n_fill / nl
        cur_mask[fill] = True
    return out_rgb, out_nrm


def save_rgba_png(path, rgb, alpha):
    """Save HxWx3 RGB + HxW alpha (row 0 = OpenGL v=0 bottom!) to PNG (flipped so row 0 = top)."""
    rgba = np.concatenate([np.clip(rgb, 0.0, 1.0), np.clip(alpha[:, :, None], 0.0, 1.0)], axis=-1)
    u8 = np.round(rgba[::-1] * 255.0).astype(np.uint8)
    Image.fromarray(u8).save(path, compress_level=6)
    print(f"  wrote {path} ({u8.shape[1]}x{u8.shape[0]} RGBA)")


def save_normal_png(path, nrm):
    """Save HxWx3 tangent normal [-1..1] (row 0 = v=0 bottom!) to RGB PNG."""
    nl = np.sqrt(np.sum(nrm * nrm, axis=-1, keepdims=True) + 1e-8)
    nn = nrm / nl
    enc = np.clip(nn * 0.5 + 0.5, 0.0, 1.0)
    u8 = np.round(enc[::-1] * 255.0).astype(np.uint8)
    Image.fromarray(u8).save(path, compress_level=6)
    print(f"  wrote {path} ({u8.shape[1]}x{u8.shape[0]} RGB normal)")


class Canvas:
    """Z-buffered soft-anti-aliased botanical sprite rasterizer (pixel coords in [0..S], y=0 bottom)."""
    def __init__(self, size):
        self.S = size
        self.rgb = np.zeros((size, size, 3), dtype=np.float32)
        self.nrm = np.zeros((size, size, 3), dtype=np.float32)
        self.nrm[:, :, 2] = 1.0
        self.alpha = np.zeros((size, size), dtype=np.float32)
        self.z = np.full((size, size), -10.0, dtype=np.float32)

    def composite_bbox(self, x0, x1, y0, y1, local_rgb, local_nrm, local_a, local_z):
        S = self.S
        ix0, ix1 = max(0, int(x0)), min(S, int(x1))
        iy0, iy1 = max(0, int(y0)), min(S, int(y1))
        if ix1 <= ix0 or iy1 <= iy0:
            return
        # Offset into local arrays if clipped
        ox0, oy0 = ix0 - int(x0), iy0 - int(y0)
        ox1, oy1 = ox0 + (ix1 - ix0), oy0 + (iy1 - iy0)
        la = local_a[oy0:oy1, ox0:ox1]
        lz = local_z[oy0:oy1, ox0:ox1]
        lr = local_rgb[oy0:oy1, ox0:ox1]
        ln = local_nrm[oy0:oy1, ox0:ox1]

        cz = self.z[iy0:iy1, ix0:ix1]
        ca = self.alpha[iy0:iy1, ix0:ix1]
        cr = self.rgb[iy0:iy1, ix0:ix1]
        cn = self.nrm[iy0:iy1, ix0:ix1]

        # Front pixels replace / alpha-blend over background; back pixels fill only where foreground is semi-transparent
        in_front = (lz >= cz - 0.002) & (la > 0.01)
        behind = (~in_front) & (la > 0.01) & (ca < 0.99)

        if in_front.any():
            # Smooth coverage blend on front edge
            f = la[in_front]
            # Where existing pixel is empty, just take new color cleanly
            ex_a = ca[in_front]
            blend_w = np.where(ex_a < 0.02, 1.0, f)
            cr[in_front] = cr[in_front] * (1.0 - blend_w[:, None]) + lr[in_front] * blend_w[:, None]
            cn[in_front] = cn[in_front] * (1.0 - blend_w[:, None]) + ln[in_front] * blend_w[:, None]
            ca[in_front] = np.clip(f + ex_a * (1.0 - f), 0.0, 1.0)
            cz[in_front] = np.where(f > 0.35, lz[in_front], np.maximum(cz[in_front], lz[in_front]))

        if behind.any():
            rem = 1.0 - ca[behind]
            f = la[behind] * rem
            tot = np.maximum(ca[behind] + f, 1e-4)
            w_new = f / tot
            cr[behind] = cr[behind] * (1.0 - w_new[:, None]) + lr[behind] * w_new[:, None]
            cn[behind] = cn[behind] * (1.0 - w_new[:, None]) + ln[behind] * w_new[:, None]
            ca[behind] = np.clip(tot, 0.0, 1.0)

        self.rgb[iy0:iy1, ix0:ix1] = cr
        self.nrm[iy0:iy1, ix0:ix1] = cn
        self.alpha[iy0:iy1, ix0:ix1] = ca
        self.z[iy0:iy1, ix0:ix1] = cz

    def draw_twig(self, pts, r0, r1, z0, z1, col_dark, col_light):
        """Draw a tapered, slightly gnarly curved woody stem along polyline pts [(x,y), ...] in [0..S]."""
        for i in range(len(pts) - 1):
            t0 = i / max(1, len(pts) - 1)
            t1 = (i + 1) / max(1, len(pts) - 1)
            ax, ay = pts[i]
            bx, by = pts[i + 1]
            ra = r0 + (r1 - r0) * t0
            rb = r0 + (r1 - r0) * t1
            za = z0 + (z1 - z0) * t0
            zb = z0 + (z1 - z0) * t1
            pad = max(ra, rb) + 3.0
            x0, x1 = math.floor(min(ax, bx) - pad), math.ceil(max(ax, bx) + pad) + 1
            y0, y1 = math.floor(min(ay, by) - pad), math.ceil(max(ay, by) + pad) + 1
            if x1 <= x0 or y1 <= y0:
                continue
            gx = np.arange(x0, x1, dtype=np.float32)[None, :]
            gy = np.arange(y0, y1, dtype=np.float32)[:, None]
            dx, dy = bx - ax, by - ay
            L2 = max(1e-5, dx * dx + dy * dy)
            L = math.sqrt(L2)
            tx, ty = dx / L, dy / L
            nx_dir, ny_dir = -ty, tx
            u = np.clip(((gx - ax) * dx + (gy - ay) * dy) / L2, 0.0, 1.0)
            px, py = ax + u * dx, ay + u * dy
            sdist = (gx - px) * nx_dir + (gy - py) * ny_dir
            rad = ra + (rb - ra) * u
            # Bark roughness along stem
            grain = 0.5 + 0.5 * np.sin(u * L * 0.45 + sdist * 0.8)
            a = smoothstep(rad + 1.1, rad - 0.7, np.abs(sdist))
            if not (a > 0.01).any():
                continue
            frac = np.clip(sdist / np.maximum(rad, 0.5), -1.0, 1.0)
            nz = np.sqrt(np.clip(1.0 - frac * frac * 0.85, 0.08, 1.0))
            n_x = nx_dir * frac * 0.82
            n_y = ny_dir * frac * 0.82
            nrm = np.stack([n_x, n_y, nz], axis=-1)
            shade = (0.62 + 0.38 * nz) * (0.85 + 0.25 * grain)
            col = (col_dark * (1.0 - shade[:, :, None]) + col_light * shade[:, :, None])
            zz = (za + (zb - za) * u) + nz * 0.025
            self.composite_bbox(x0, x1, y0, y1, col, nrm, a, zz)

    def draw_needle_plume(self, bx, by, angle, length, width, z_base, z_tip, col_base, col_tip, rng, dense=1.0, curve=0.14):
        """
        Draw a single botanical Metasequoia / Bald-Cypress feathery pinnate needle shoot!
        A thin woody central rachis carrying 14-24 opposite pairs of delicate flat linear needles.
        """
        ca, sa = math.cos(angle), math.sin(angle)
        # Bounding box in canvas space
        span = length * 1.18 + width * 0.8 + 8.0
        # Estimate tip with curve
        mx = bx + ca * length * 0.5 - sa * length * curve * 0.35
        my = by + sa * length * 0.5 + ca * length * curve * 0.35
        tx = bx + ca * length - sa * length * curve
        ty = by + sa * length + ca * length * curve
        x0 = math.floor(min(bx, mx, tx) - width * 0.85 - 4)
        x1 = math.ceil(max(bx, mx, tx) + width * 0.85 + 4) + 1
        y0 = math.floor(min(by, my, ty) - width * 0.85 - 4)
        y1 = math.ceil(max(by, my, ty) + width * 0.85 + 4) + 1
        if x1 <= x0 or y1 <= y0 or (x1 - x0) > self.S or (y1 - y0) > self.S:
            return
        gx = np.arange(x0, x1, dtype=np.float32)[None, :] - bx
        gy = np.arange(y0, y1, dtype=np.float32)[:, None] - by

        # Local shoot coords: v along shoot [0..1], u across shoot [-1..1]
        along = (gx * ca + gy * sa) / max(length, 1.0)
        perp_raw = (-gx * sa + gy * ca)
        bend = curve * length * (along * along)
        perp = (perp_raw - bend) / max(width * 0.5, 1.0)

        # Graceful tapered Metasequoia shoot outline (widest at v=0.28..0.45, tapered tip at v=1.0)
        v_c = np.clip(along, 0.0, 1.0)
        env = np.power(np.sin(np.power(v_c, 0.72) * math.pi), 0.52)
        env = np.where((along < -0.02) | (along > 1.03), 0.0, env)
        ap = np.abs(perp)
        side = np.where(perp >= 0.0, 1.0, -1.0)

        # Individual opposite/sub-opposite flat needles angling forward along the shoot
        n_pairs = int(14 + (length / 18.0) * dense)
        n_pairs = max(11, min(30, n_pairs))
        # Swept forward angle (~42 deg from rachis) + gentle outer droop
        sweep = 0.24 * ap + 0.06 * ap * ap
        n_coord = (along - sweep * (0.92 - 0.28 * v_c)) * n_pairs + np.where(side > 0, 0.0, 0.25)
        n_idx = np.floor(n_coord)
        n_frac = (n_coord - n_idx) - 0.5

        n_rnd = hash2(n_idx, side + 2.0, float(rng.uniform(0, 100)))
        n_len = env * (0.84 + 0.24 * n_rnd)
        t_needle = ap / np.maximum(n_len, 1e-3)

        # Crisp flat linear needle width (soft rounded tip, real foliage solidity so mipmaps never thin!)
        n_hw = (0.37 * (0.88 + 0.16 * (1.0 - t_needle)) * smoothstep(1.03, 0.76, t_needle))
        # Soft anti-aliased edge (~1.1 px in local space)
        px_u = 1.15 / max(length / n_pairs, 2.0)
        needle_a = smoothstep(n_hw + px_u, n_hw - px_u * 0.65, np.abs(n_frac))
        needle_a *= smoothstep(1.02, 0.92, t_needle) * smoothstep(-0.01, 0.03, along) * smoothstep(1.02, 0.95, along)

        # Thin central woody-green shoot stem
        stem_w = (2.1 * (1.0 - 0.65 * v_c) + 0.6) / max(width * 0.5, 1.0)
        stem_a = smoothstep(stem_w * 1.4, stem_w * 0.4, ap) * smoothstep(-0.02, 0.02, along) * smoothstep(0.98, 0.90, along)
        alpha = np.clip(np.maximum(needle_a, stem_a), 0.0, 1.0)
        if not (alpha > 0.01).any():
            return

        # 3D Normal: V-dihedral shoot cup + needle cross-bevel + slight shoot tilt!
        tilt_x = rng.uniform(-0.26, 0.26)
        tilt_y = rng.uniform(-0.26, 0.26)
        # Local normal across needle + dihedral lift away from stem
        ln_p = side * 0.28 * (0.4 + 0.6 * t_needle) + np.clip(n_frac / np.maximum(n_hw, 0.1), -1.0, 1.0) * 0.22 * (-0.35)
        ln_a = np.clip(n_frac / np.maximum(n_hw, 0.1), -1.0, 1.0) * 0.34 - (v_c - 0.3) * 0.24
        # Rotate local (along, perp) normal back into atlas (x, y)
        nx = ln_a * ca - ln_p * sa + tilt_x
        ny = ln_a * sa + ln_p * ca + tilt_y
        nz = np.full_like(nx, 0.88)
        nl = np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
        nrm = np.stack([nx / nl, ny / nl, nz / nl], axis=-1)

        # Rich botanical needle color: darker near rachis, fresh olive toward outer tips, midvein highlight, woody stem
        midvein = np.exp(-((n_frac / 0.10) ** 2)) * (1.0 - t_needle) * needle_a
        col_n = col_base[None, None, :] * (1.0 - (0.35 * v_c + 0.45 * np.clip(t_needle, 0, 1))[:, :, None]) \
              + col_tip[None, None, :] * (0.35 * v_c + 0.45 * np.clip(t_needle, 0, 1))[:, :, None]
        # Per-needle subtle shade jitter so the plume reads as real living foliage
        col_n *= (0.86 + 0.28 * n_rnd)[:, :, None]
        col_n += np.array([0.025, 0.038, 0.010], dtype=np.float32) * midvein[:, :, None]
        stem_col = np.array([0.19, 0.15, 0.08], dtype=np.float32)
        stem_mix = smoothstep(0.25, 0.8, stem_a) * (1.0 - needle_a * 0.35)
        col = col_n * (1.0 - stem_mix[:, :, None]) + stem_col[None, None, :] * stem_mix[:, :, None]

        # Depth along shoot + slight arch lift in middle
        zz = z_base + (z_tip - z_base) * v_c + np.sin(v_c * math.pi) * 0.04 - ap * 0.025
        self.composite_bbox(x0, x1, y0, y1, col, nrm, alpha, zz)

    def draw_broadleaf(self, bx, by, angle, length, width, z_val, col_dark, col_mid, col_tip, rng):
        """
        Draw one hyper-detailed Paleocene cloud-forest laurel/evergreen canopy leaf:
          - Tapered petiole + elliptic/lanceolate blade with acuminate drip tip
          - Raised pale midrib + 7-9 delicate arching lateral veins + glossy 3D keeled cross-section normal
          - Natural slight organic asymmetry, edge wave, mottling, and occasional subtle tip aging
        """
        ca, sa = math.cos(angle), math.sin(angle)
        curve = rng.uniform(-0.14, 0.14)
        pad = width * 0.85 + 6.0
        tx = bx + ca * length - sa * length * curve
        ty = by + sa * length + ca * length * curve
        mx = bx + ca * length * 0.5 - sa * length * curve * 0.35
        my = by + sa * length * 0.5 + ca * length * curve * 0.35
        x0 = math.floor(min(bx, mx, tx) - pad)
        x1 = math.ceil(max(bx, mx, tx) + pad) + 1
        y0 = math.floor(min(by, my, ty) - pad)
        y1 = math.ceil(max(by, my, ty) + pad) + 1
        if x1 <= x0 or y1 <= y0 or (x1 - x0) > self.S or (y1 - y0) > self.S:
            return
        gx = np.arange(x0, x1, dtype=np.float32)[None, :] - bx
        gy = np.arange(y0, y1, dtype=np.float32)[:, None] - by

        along = (gx * ca + gy * sa) / max(length, 1.0)
        perp_raw = -gx * sa + gy * ca
        bend = curve * length * (along * along)
        perp = (perp_raw - bend) / max(width * 0.5, 1.0)

        # Petiole [0..0.11] + blade [0.10..1.0]
        v = np.clip((along - 0.10) / 0.90, 0.0, 1.0)
        # Elliptic-lanceolate cloud-forest leaf with crisp pointed acuminate drip tip!
        # Widest around v = 0.34, slender pointed drip tip tapering cleanly to v = 1.0
        env = np.power(np.maximum(v, 1e-5), 0.52) * np.power(np.maximum(1.0 - v, 1e-5), 1.05) / 0.312
        drip = np.exp(-((v - 0.86) / 0.14) ** 2) * 0.14 * np.clip((1.0 - v) / 0.16, 0.0, 1.0)
        hw = np.clip(env * 0.94 + drip, 0.0, 1.04)
        # Subtle natural margin undulation
        w_ph = rng.uniform(0, 6.28)
        hw *= 1.0 + 0.032 * np.sin(v * 14.0 + w_ph) * np.sin(v * math.pi)
        hw = np.where((along < 0.10) | (along > 1.01), 0.0, hw)

        ap = np.abs(perp)
        px_u = 1.6 / max(width * 0.5, 2.0)
        blade_a = smoothstep(hw + px_u, hw - px_u * 0.7, ap) * smoothstep(0.09, 0.13, along) * smoothstep(1.01, 0.97, along)

        # Slender petiole stalk
        pet_w = 2.0 / max(width * 0.5, 2.0)
        pet_a = smoothstep(pet_w * 1.4, pet_w * 0.4, ap) * smoothstep(-0.02, 0.01, along) * smoothstep(0.16, 0.11, along)
        alpha = np.clip(np.maximum(blade_a, pet_a), 0.0, 1.0)
        if not (alpha > 0.01).any():
            return

        # Veins: central midrib + 8 pairs of curved lateral veins sweeping toward tip
        midrib = np.exp(-((ap / (0.042 * (1.0 - 0.65 * v) + 0.014)) ** 2)) * (1.0 - 0.35 * v) * blade_a
        lat_coord = v * 8.5 - np.power(np.clip(ap / np.maximum(hw, 0.12), 0.0, 1.0), 1.35) * 2.1 + 0.25
        lat_d = np.abs((lat_coord - np.floor(lat_coord)) - 0.5)
        lat_vein = smoothstep(0.085, 0.012, lat_d) * smoothstep(0.04, 0.14, ap) * smoothstep(0.95, 0.68, ap / np.maximum(hw, 0.1)) * blade_a

        # Organic cellular mottling & subtle edge age
        mott = vnoise(v * 7.0 + rng.uniform(0, 20), perp * 5.0 + rng.uniform(0, 20), 41.0)
        age = smoothstep(0.84, 1.0, v) * smoothstep(0.45, 0.85, mott) * (1.0 if rng.random() < 0.35 else 0.0)

        # 3D Leaf Normal: keeled V-trough midrib + arched blade camber + vein groove + per-leaf 3D tilt!
        tilt_x = rng.uniform(-0.34, 0.34)
        tilt_y = rng.uniform(-0.34, 0.34)
        side = np.where(perp >= 0.0, 1.0, -1.0)
        # Keeled V-trough lifts edges slightly (normal tilts toward midrib), plus longitudinal dome camber
        ln_p = -side * 0.26 * (1.0 - 0.4 * ap / np.maximum(hw, 0.15)) + side * lat_vein * 0.14
        ln_a = (0.42 - v) * 0.38 - lat_vein * 0.12
        nx = ln_a * ca - ln_p * sa + tilt_x
        ny = ln_a * sa + ln_p * ca + tilt_y
        nz = np.full_like(nx, 0.86)
        nl = np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
        nrm = np.stack([nx / nl, ny / nl, nz / nl], axis=-1)

        # Rich realistic dark-olive laurel color: shaded leaf base -> rich glossy olive mid -> slightly brighter tip
        t_col = np.clip(v * 0.72 + mott * 0.28, 0.0, 1.0)
        base_c = col_dark[None, None, :] * (1.0 - t_col[:, :, None]) + col_mid[None, None, :] * t_col[:, :, None]
        # Subtle upper-half highlight & tip warmth
        lit = smoothstep(0.25, 0.85, v) * (0.6 + 0.4 * mott)
        col = base_c * (1.0 - 0.35 * lit[:, :, None]) + col_tip[None, None, :] * (0.35 * lit[:, :, None])
        # Pale olive-chartreuse midrib & delicate lateral veins
        vein_c = col * np.array([1.28, 1.38, 0.92], dtype=np.float32) + np.array([0.025, 0.032, 0.008], dtype=np.float32)
        col = col * (1.0 - (midrib * 0.58 + lat_vein * 0.22)[:, :, None]) + vein_c * (midrib * 0.58 + lat_vein * 0.22)[:, :, None]
        # Subtle weathered copper-olive margin/tip touch on select older leaves
        col = col * (1.0 - age[:, :, None] * 0.55) + np.array([0.28, 0.22, 0.10], dtype=np.float32) * (age[:, :, None] * 0.55)
        # Woody petiole
        pet_mix = smoothstep(0.25, 0.8, pet_a) * (1.0 - blade_a)
        pet_c = np.array([0.20, 0.16, 0.09], dtype=np.float32)
        col = col * (1.0 - pet_mix[:, :, None]) + pet_c[None, None, :] * pet_mix[:, :, None]

        # 3D depth with slight arch along blade
        zz = z_val + np.sin(v * math.pi) * 0.055 - ap * 0.015
        self.composite_bbox(x0, x1, y0, y1, col, nrm, alpha, zz)


def build_conifer_cell(cell_size, seed, variant):
    """Build one 1024x1024 Metasequoia / Bald-Cypress asymmetrical branch-spray cell."""
    rng = np.random.default_rng(seed)
    cv = Canvas(cell_size)
    S = float(cell_size)

    # Stem root near bottom-center (v=0.03..0.80) so all apex plumes finish cleanly inside cell border!
    lean = [-0.045, 0.055, -0.06, 0.035][variant]
    main_pts = []
    n_seg = 12
    for i in range(n_seg):
        t = i / (n_seg - 1)
        x = S * (0.50 + lean * math.sin(t * math.pi * 1.15) + 0.020 * math.sin(t * 5.2 + variant * 1.7))
        y = S * (0.03 + 0.75 * t)
        main_pts.append((x, y))

    # Helper to sample point & tangent along main stem
    def sample_stem(t):
        f = np.clip(t, 0.0, 1.0) * (n_seg - 1)
        i0 = min(n_seg - 2, int(f))
        frac = f - i0
        ax, ay = main_pts[i0]
        bx, by = main_pts[i0 + 1]
        x = ax + (bx - ax) * frac
        y = ay + (by - ay) * frac
        ang = math.atan2(by - ay, bx - ax)
        return x, y, ang

    # Palette (sRGB, muted Paleocene Metasequoia / bald-cypress viridian-olive!)
    c_back_base = np.array([0.11, 0.17, 0.07], dtype=np.float32)
    c_back_tip  = np.array([0.17, 0.25, 0.10], dtype=np.float32)
    c_mid_base  = np.array([0.17, 0.25, 0.10], dtype=np.float32)
    c_mid_tip   = np.array([0.25, 0.35, 0.14], dtype=np.float32)
    c_top_base  = np.array([0.21, 0.30, 0.12], dtype=np.float32)
    c_top_tip   = np.array([0.32, 0.42, 0.17], dtype=np.float32)
    bark_dark   = np.array([0.12, 0.09, 0.055], dtype=np.float32)
    bark_light  = np.array([0.25, 0.19, 0.12], dtype=np.float32)

    # 1. Generate lateral sub-branches (6-8 pairs alternating along main stem)
    lateral_branches = []
    n_lat = [14, 13, 15, 12][variant]
    for k in range(n_lat):
        t = 0.10 + (k / (n_lat - 1)) * 0.78 + rng.uniform(-0.015, 0.015)
        t = float(np.clip(t, 0.08, 0.90))
        side = 1.0 if (k % 2 == 0) else -1.0
        sx, sy, sang = sample_stem(t)
        # Crown envelope along bough: fullest in lower-mid (t=0.22..0.55), tapering toward tip
        env = math.sin(math.pow(t, 0.65) * math.pi)
        spread = [0.76, 0.68, 0.84, 0.66][variant]
        br_len = S * (0.14 + 0.29 * env) * spread * rng.uniform(0.84, 1.12)
        # Natural acute branching angle (38..56 deg off main stem, tighter near tip)
        off_ang = side * (0.98 - 0.42 * t + rng.uniform(-0.12, 0.14))
        br_ang = sang + off_ang
        droop = side * rng.uniform(-0.18, 0.10)
        pts = []
        for j in range(6):
            u = j / 5.0
            a_u = br_ang + droop * u
            px = sx + math.cos(a_u) * br_len * u
            py = sy + math.sin(a_u) * br_len * u
            pts.append((px, py))
        lateral_branches.append((t, side, pts, br_len, br_ang))

    # 2. BACK LAYER: dark shadowed feathery underside plumes (gives lush macro solidity & micro depth!)
    for t, side, pts, br_len, br_ang in lateral_branches:
        n_pl = 4 if br_len > S * 0.22 else 3
        for j in range(n_pl):
            u = 0.22 + (j / max(1, n_pl - 1)) * 0.72
            idx = min(len(pts) - 2, int(u * (len(pts) - 1)))
            px, py = pts[idx]
            ang = br_ang + rng.uniform(-0.62, 0.62)
            plen = S * rng.uniform(0.11, 0.19) * (0.78 + 0.35 * (1.0 - t * 0.5))
            pw = plen * rng.uniform(0.36, 0.48)
            cv.draw_needle_plume(
                px, py, ang, plen, pw,
                0.18 + 0.08 * t, 0.28 + 0.08 * t,
                c_back_base, c_back_tip, rng, dense=1.15, curve=rng.uniform(-0.18, 0.18),
            )

    # 3. WOODY MAIN STEM & LATERAL SUB-TWIGS (visible at micro scale peeking through foliage!)
    cv.draw_twig(main_pts, S * 0.0115, S * 0.0028, 0.46, 0.52, bark_dark, bark_light)
    for t, side, pts, br_len, br_ang in lateral_branches:
        r_start = S * (0.0055 * (1.0 - 0.55 * t) + 0.0018)
        cv.draw_twig(pts, r_start, S * 0.0012, 0.44, 0.49, bark_dark, bark_light)

    # 4. MID LAYER: lush opposite feathery Metasequoia sprays radiating cleanly along every lateral twig!
    for t, side, pts, br_len, br_ang in lateral_branches:
        n_pl = 6 if br_len > S * 0.24 else 4
        for j in range(n_pl):
            u = 0.12 + (j / max(1, n_pl - 1)) * 0.88
            f = u * (len(pts) - 1)
            i0 = min(len(pts) - 2, int(f))
            frac = f - i0
            px = pts[i0][0] + (pts[i0 + 1][0] - pts[i0][0]) * frac
            py = pts[i0][1] + (pts[i0 + 1][1] - pts[i0][1]) * frac
            s2 = 1.0 if (j % 2 == 0) else -1.0
            ang = br_ang + s2 * rng.uniform(0.28, 0.72) * (1.0 - 0.45 * u)
            plen = S * rng.uniform(0.11, 0.20) * (1.0 - 0.35 * u) * (0.85 + 0.25 * (1.0 - t * 0.4))
            pw = plen * rng.uniform(0.34, 0.46)
            z0 = 0.50 + 0.12 * u + rng.uniform(-0.03, 0.03)
            cv.draw_needle_plume(
                px, py, ang, plen, pw,
                z0, z0 + 0.12,
                c_mid_base, c_mid_tip, rng, dense=1.25, curve=s2 * rng.uniform(0.06, 0.20),
            )
        # Terminal growing plume continuing each lateral branch tip!
        tx, ty = pts[-1]
        plen = S * rng.uniform(0.11, 0.17) * (0.82 + 0.28 * (1.0 - t * 0.5))
        cv.draw_needle_plume(
            tx, ty, br_ang + rng.uniform(-0.18, 0.18), plen, plen * 0.38,
            0.66, 0.80, c_top_base, c_top_tip, rng, dense=1.2, curve=rng.uniform(-0.14, 0.14),
        )

    # 5. UPPER / SUNLIT SHOOTS along main spine & living crown tip (overlapping over woody stem)
    for k in range(11):
        t = 0.16 + (k / 10.0) * 0.78
        sx, sy, sang = sample_stem(t)
        s2 = 1.0 if (k % 2 == 0) else -1.0
        ang = sang + s2 * rng.uniform(0.25, 0.82) * (1.0 - 0.4 * t)
        plen = S * rng.uniform(0.10, 0.18) * (1.0 - 0.28 * t)
        cv.draw_needle_plume(
            sx, sy, ang, plen, plen * rng.uniform(0.36, 0.46),
            0.72 + 0.10 * t, 0.88 + 0.08 * t,
            c_top_base, c_top_tip, rng, dense=1.25, curve=s2 * rng.uniform(0.05, 0.16),
        )
    # Apex terminal shoot
    ax, ay, aang = sample_stem(0.96)
    cv.draw_needle_plume(ax, ay, aang + rng.uniform(-0.10, 0.10), S * 0.15, S * 0.058, 0.84, 0.96, c_top_base, c_top_tip, rng, dense=1.2, curve=rng.uniform(-0.08, 0.08))

    # Keep a clean 14px margin so neighboring atlas cells never bleed across mip levels!
    margin = 14
    fade_x = smoothstep(0, margin, np.arange(cell_size, dtype=np.float32)) * smoothstep(cell_size - 1, cell_size - 1 - margin, np.arange(cell_size, dtype=np.float32))
    fade_y = smoothstep(0, margin, np.arange(cell_size, dtype=np.float32)) * smoothstep(cell_size - 1, cell_size - 1 - margin, np.arange(cell_size, dtype=np.float32))
    cv.alpha *= fade_y[:, None] * fade_x[None, :]
    return cv


def build_broadleaf_cell(cell_size, seed, variant):
    """Build one 1024x1024 lush Paleocene cloud-forest laurel/evergreen canopy leaf-branch spray cell."""
    rng = np.random.default_rng(seed)
    cv = Canvas(cell_size)
    S = float(cell_size)

    # Forked woody canopy twig growing from bottom-center (v=0.04..0.72) -> tips finish cleanly inside cell!
    lean = [-0.035, 0.045, -0.05, 0.03][variant]
    main_pts = []
    for i in range(9):
        t = i / 8.0
        x = S * (0.50 + lean * math.sin(t * math.pi) + 0.022 * math.sin(t * 4.5 + variant * 2.1))
        y = S * (0.04 + 0.66 * t)
        main_pts.append((x, y))

    def sample_stem(t):
        f = np.clip(t, 0.0, 1.0) * 8.0
        i0 = min(7, int(f))
        frac = f - i0
        ax, ay = main_pts[i0]
        bx, by = main_pts[i0 + 1]
        return ax + (bx - ax) * frac, ay + (by - ay) * frac, math.atan2(by - ay, bx - ax)

    # Create 10-12 forked woody sub-branches spreading widely into a rich rounded canopy bouquet!
    sub_branches = []
    n_sub = [10, 11, 10, 12][variant]
    for k in range(n_sub):
        t = 0.14 + (k / (n_sub - 1)) * 0.82
        side = 1.0 if (k % 2 == 0) else -1.0
        sx, sy, sang = sample_stem(t)
        br_ang = sang + side * rng.uniform(0.42, 1.15) * (1.0 - 0.28 * t)
        env = math.sin(math.pow(t, 0.72) * math.pi)
        br_len = S * rng.uniform(0.18, 0.34) * (0.58 + 0.56 * env)
        pts = []
        bend = rng.uniform(-0.24, 0.24)
        for j in range(5):
            u = j / 4.0
            a = br_ang + bend * u
            pts.append((sx + math.cos(a) * br_len * u, sy + math.sin(a) * br_len * u))
        sub_branches.append((t, side, pts, br_ang))

    # Paleocene cloud-forest evergreen laurel palette (strictly muted deep olive / viridian / sunlit moss!)
    c_back = (np.array([0.070, 0.118, 0.042], np.float32), np.array([0.118, 0.182, 0.064], np.float32), np.array([0.158, 0.228, 0.082], np.float32))
    c_mid  = (np.array([0.115, 0.185, 0.060], np.float32), np.array([0.190, 0.280, 0.098], np.float32), np.array([0.258, 0.355, 0.128], np.float32))
    c_top  = (np.array([0.165, 0.245, 0.080], np.float32), np.array([0.252, 0.352, 0.126], np.float32), np.array([0.338, 0.435, 0.165], np.float32))
    bark_d = np.array([0.11, 0.085, 0.055], dtype=np.float32)
    bark_l = np.array([0.24, 0.185, 0.125], dtype=np.float32)

    # Collect ~120-150 individual crisp canopy leaves per cell (real 8-14 cm leaf scale, lush ~42-48% cluster fill!)
    nodes = []
    for t, side, pts, br_ang in sub_branches:
        for j in range(1, len(pts)):
            px, py = pts[j]
            u = j / (len(pts) - 1)
            n_lf = 4 if j >= len(pts) - 2 else 3
            for m in range(n_lf):
                ang = br_ang + rng.uniform(-1.35, 1.35) if m > 0 else br_ang + rng.uniform(-0.35, 0.35)
                ll = S * rng.uniform(0.082, 0.148) * (0.86 + 0.24 * (1.0 - u * 0.30))
                lw = ll * rng.uniform(0.36, 0.48)
                layer = int(rng.choice([0, 1, 2], p=[0.28, 0.42, 0.30]))
                z_v = [0.20, 0.56, 0.82][layer] + rng.uniform(-0.08, 0.08) + u * 0.06
                nodes.append((z_v, layer, px + rng.uniform(-14, 14), py + rng.uniform(-14, 14), ang, ll, lw))
    for k in range(28):
        t = 0.16 + (k / 27.0) * 0.84
        sx, sy, sang = sample_stem(t)
        ang = sang + rng.uniform(-1.55, 1.55)
        ll = S * rng.uniform(0.082, 0.142)
        lw = ll * rng.uniform(0.38, 0.48)
        layer = 0 if k % 3 == 0 else (2 if t > 0.58 else 1)
        z_v = [0.22, 0.58, 0.85][layer] + rng.uniform(-0.06, 0.06)
        nodes.append((z_v, layer, sx + rng.uniform(-18, 18), sy + rng.uniform(-14, 14), ang, ll, lw))

    # Draw back-layer leaves first
    for z_v, layer, px, py, ang, ll, lw in [n for n in nodes if n[1] == 0]:
        cv.draw_broadleaf(px, py, ang, ll, lw, z_v, *c_back, rng)

    # Draw woody forked branches
    cv.draw_twig(main_pts, S * 0.012, S * 0.0032, 0.44, 0.50, bark_d, bark_l)
    for t, side, pts, br_ang in sub_branches:
        cv.draw_twig(pts, S * 0.006, S * 0.0018, 0.42, 0.48, bark_d, bark_l)

    # Draw mid & top leaves sorted by z
    front_nodes = sorted([n for n in nodes if n[1] >= 1], key=lambda x: x[0])
    for z_v, layer, px, py, ang, ll, lw in front_nodes:
        pal = c_mid if layer == 1 else c_top
        cv.draw_broadleaf(px, py, ang, ll, lw, z_v, *pal, rng)

    # Clean 14px cell border margin so 2x2 atlas mipmaps never bleed across cell edges
    margin = 14
    fade = smoothstep(0, margin, np.arange(cell_size, dtype=np.float32)) * smoothstep(cell_size - 1, cell_size - 1 - margin, np.arange(cell_size, dtype=np.float32))
    cv.alpha *= fade[:, None] * fade[None, :]
    return cv


def build_2x2_atlas(name, cell_fn, seeds):
    t0 = time.time()
    CELL = 1024
    FULL = CELL * 2
    rgb = np.zeros((FULL, FULL, 3), dtype=np.float32)
    nrm = np.zeros((FULL, FULL, 3), dtype=np.float32)
    nrm[:, :, 2] = 1.0
    alpha = np.zeros((FULL, FULL), dtype=np.float32)

    for v in range(4):
        cv = cell_fn(CELL, seeds[v], v)
        col = v % 2
        row = v // 2   # row 0 = bottom half (v in [0..0.5]), row 1 = top half (v in [0.5..1.0])
        y0, y1 = row * CELL, (row + 1) * CELL
        x0, x1 = col * CELL, (col + 1) * CELL
        # Dilate inside each cell individually so neighboring cells never bleed colors into each other!
        c_rgb, c_nrm = dilate_edges(cv.rgb, cv.nrm, cv.alpha, iters=24)
        rgb[y0:y1, x0:x1] = c_rgb
        nrm[y0:y1, x0:x1] = c_nrm
        alpha[y0:y1, x0:x1] = cv.alpha
        cov = float((cv.alpha > 0.35).mean() * 100.0)
        print(f"  [{name}] cell {v} coverage={cov:.1f}%")

    save_rgba_png(os.path.join(TEX_DIR, f"{name}_atlas.png"), rgb, alpha)
    save_normal_png(os.path.join(TEX_DIR, f"{name}_nor.png"), nrm)
    print(f"  [{name}] done in {time.time() - t0:.1f}s")


def generate_upgraded_fern_atlas():
    """
    2048x2048 upgraded bipinnate Cyathea / Blechnum cloud-forest fern frond!
    Preserves exact UV layout (u=0.5 rachis, v=0 base -> v=1 tip) while replacing uniform wavy ribbons
    with crisp finely lobed botanical pinnules, fibrous woody rachis, natural mottling & 24px RGB dilation.
    """
    t0 = time.time()
    N = 2048
    u = np.linspace(0.0, 1.0, N, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, N, dtype=np.float32)[:, None]
    u = np.broadcast_to(u, (N, N)).copy()
    v = np.broadcast_to(v, (N, N)).copy()

    cx = 0.5 + np.sin(v * 3.8) * 0.010 * v
    dx = u - cx
    ax = np.abs(dx)
    side = np.sign(dx + 1e-7)

    # Lush tapered tree-fern frond silhouette
    env = np.power(np.clip(np.sin(np.power(v, 0.76) * math.pi), 0.0, 1.0), 0.58) * 0.475
    env *= smoothstep(0.02, 0.10, v)

    # Fibrous central woody rachis
    stem_w = 0.0125 * (1.0 - v * 0.78) + 0.0018
    stem_mask = smoothstep(stem_w * 1.25, stem_w * 0.45, ax) * smoothstep(0.988, 0.94, v) * smoothstep(0.0, 0.025, v)

    # 28 alternating sweeping pinnae (leaflets)
    v_warped = v + 0.24 * v * v
    n_pairs = 28.0
    rel_x = ax / np.maximum(env, 0.09)
    curve = rel_x * 0.078 * (1.0 - 0.34 * v) + np.power(np.clip(rel_x, 0.0, 1.25), 1.65) * 0.042
    pinna_coord = (v_warped - curve) * n_pairs + np.where(side > 0, 0.0, 0.46)
    p_idx = np.floor(pinna_coord)
    p_frac = pinna_coord - p_idx - 0.5

    p_rnd = hash2(p_idx, side + 3.0, 17.0)
    pinna_len = env * (0.87 + 0.20 * p_rnd)
    t_along = np.clip(ax / np.maximum(pinna_len, 1e-4), 0.0, 1.4)

    # TRUE BIPINNATE PINNULE LOBES along every pinna (crisp serrated botanical leaflets, zero sine-ribbon look!)
    n_lobes = 13.0 + 7.0 * np.clip(env / 0.45, 0.0, 1.0)
    lobe_coord = t_along * n_lobes + np.where(p_frac >= 0.0, 0.0, 0.25)
    lobe_f = (lobe_coord - np.floor(lobe_coord)) - 0.5
    # Deeply scalloped rounded pinnules tapering toward pinna tip
    lobe_cut = np.power(np.clip(1.0 - np.abs(lobe_f) * 2.0, 0.0, 1.0), 0.55)
    p_base_w = 0.40 * np.power(np.clip(1.0 - t_along, 0.0, 1.0), 0.46) * smoothstep(0.0, 0.02, t_along)
    # Deeper notches between pinnules near wide mid-pinna, merging smoothly into serrated tip
    notch_depth = 0.42 * smoothstep(0.04, 0.16, t_along) * smoothstep(0.95, 0.65, t_along)
    p_half_w = p_base_w * (1.0 - notch_depth + notch_depth * lobe_cut)
    # Crisp 2K anti-aliased edge
    pinna_mask = smoothstep(p_half_w + 0.032, p_half_w - 0.028, np.abs(p_frac)) * smoothstep(1.005, 0.955, t_along) * smoothstep(0.035, 0.075, v)
    # Thin sub-rachis (costa) connecting pinnules cleanly to main rachis
    costa_mask = smoothstep(0.055, 0.022, np.abs(p_frac)) * smoothstep(0.97, 0.85, t_along) * smoothstep(0.035, 0.075, v)
    alpha = np.clip(np.maximum(np.maximum(stem_mask, pinna_mask), costa_mask), 0.0, 1.0)

    # Botanical height field for crisp 2K normal map: rounded rachis + raised pinna midvein + pinnule veins
    pinna_midvein = np.exp(-((p_frac / 0.042) ** 2)) * np.clip(1.0 - t_along, 0.0, 1.0) * 0.52 * pinna_mask
    pinnule_dome = lobe_cut * smoothstep(p_half_w, 0.0, np.abs(p_frac)) * 0.26 * pinna_mask
    fine_veins = (0.5 + 0.5 * np.sin((t_along * 44.0 - np.abs(p_frac) * 14.0) * math.pi)) * 0.10 * pinna_mask
    stem_h = np.sqrt(np.clip(1.0 - (ax / np.maximum(stem_w, 1e-4)) ** 2, 0.0, 1.0)) * 0.96 * stem_mask
    leaf_h = np.clip(0.30 * pinna_mask + pinna_midvein + pinnule_dome + fine_veins + stem_h, 0.0, 1.0)

    # Height -> tangent normal
    hy_p = np.vstack([leaf_h[1:, :], leaf_h[-1:, :]])
    hy_m = np.vstack([leaf_h[:1, :], leaf_h[:-1, :]])
    hx_p = np.hstack([leaf_h[:, 1:], leaf_h[:, -1:]])
    hx_m = np.hstack([leaf_h[:, :1], leaf_h[:, :-1]])
    nx = -(hx_p - hx_m) * 0.5 * 11.0
    ny = -(hy_p - hy_m) * 0.5 * 11.0
    nz = np.ones_like(leaf_h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nrm = np.stack([nx * inv, ny * inv, nz * inv], axis=-1)

    # Natural muted Paleocene viridian-olive sRGB albedo + weathered tips + woody umber rachis
    var_n = fbm2(u * 9.0, v * 11.0, 4, 33.0)
    micro_n = vnoise(u * 54.0, v * 64.0, 71.0)
    tip_age = smoothstep(0.74, 0.99, t_along) * smoothstep(0.52, 0.84, var_n)
    r = 0.21 + 0.10 * var_n + 0.03 * micro_n + 0.06 * v + 0.17 * tip_age
    g = 0.34 + 0.14 * var_n + 0.04 * micro_n + 0.07 * v - 0.04 * tip_age
    b = 0.13 + 0.05 * var_n + 0.02 * micro_n + 0.025 * tip_age
    # Subtle depth shading inside pinnule notches + brighter chartreuse midveins + dark umber rachis
    notch_ao = 0.82 + 0.18 * lobe_cut
    r = r * notch_ao + pinna_midvein * 0.08
    g = g * notch_ao + pinna_midvein * 0.11
    b = b * notch_ao
    r = r * (1.0 - stem_mask * 0.82) + 0.26 * stem_mask * 0.82
    g = g * (1.0 - stem_mask * 0.82) + 0.23 * stem_mask * 0.82
    b = b * (1.0 - stem_mask * 0.82) + 0.11 * stem_mask * 0.82
    rgb = np.stack([r, g, b], axis=-1)

    # Alpha-edge RGB & normal dilation so 2K mipmaps NEVER fringe dark!
    rgb_d, nrm_d = dilate_edges(rgb, nrm, alpha, iters=24)
    save_rgba_png(os.path.join(TEX_DIR, "fern_atlas.png"), rgb_d, alpha)
    save_normal_png(os.path.join(TEX_DIR, "fern_nor.png"), nrm_d)
    print(f"  [fern 2K] done in {time.time() - t0:.1f}s (coverage={float((alpha > 0.35).mean() * 100):.1f}%)")


if __name__ == "__main__":
    print("Baking 2K Botanical Foliage Atlases...")
    build_2x2_atlas("conifer_bough", build_conifer_cell, [101, 202, 303, 404])
    build_2x2_atlas("broadleaf_bough", build_broadleaf_cell, [505, 606, 707, 808])
    generate_upgraded_fern_atlas()
    print("All 2K botanical atlases complete!")
