"""
SERPENT LAB — Milestone 5 Botanical & Anatomical Texture Baker (runs inside Blender Python + NumPy)
Generates high-resolution textures directly into public/tex/:
  1. head_plates.png (1024x512 RGBA, linear) + head_nor.png (1024x512 RGB, linear tangent normal):
     Seamless single-lattice anatomically graded Paleocene Titanoboa cranial scalation (C1.jpg!):
     - Broad weathered rostral, nasal, prefrontal & supraocular shields at snout/crown
     - Stepped rectangular supralabial & infralabial lip plates along the mouth margin
     - Smoothly graded finer organic polygonal temporal/occipital scales transitioning seamlessly into neck
     - Deep keratin plate crevices (G), scale tone cell ID (B), micro-scratches & wear (A)
  2. fern_atlas.png (1024x1024 RGBA, sRGB) + fern_nor.png (1024x1024 RGB, linear):
     Botanical pinnate Cyathea / Blechnum fern frond with gracefully curved alternating serrated pinnae,
     grooved rachis, chevron lateral veins, and weathered tips
  3. moss_tuft.png (512x512 RGBA, sRGB):
     Fine branching epiphytic cloud-forest moss & hanging lichen garlands (B1/C1)

Run: /Users/joeasare/.local/bin/blender -b -P tools/blender/gen_textures.py
"""
import math
import os
import bpy
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
TEX_DIR = os.path.join(ROOT_DIR, "public", "tex")
os.makedirs(TEX_DIR, exist_ok=True)


def save_png(path, rgba_float):
    """Save HxWx4 float32 [0..1] array (row 0 = bottom in OpenGL UV space!) directly to PNG."""
    h, w, _ = rgba_float.shape
    img = bpy.data.images.new(os.path.basename(path), width=w, height=h, alpha=True)
    img.colorspace_settings.name = "Non-Color"
    arr = np.clip(rgba_float, 0.0, 1.0).astype(np.float32)
    img.pixels.foreach_set(arr.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    print(f"Wrote {path} ({w}x{h})")


def smoothstep_np(e0, e1, x):
    """Exact GLSL-compatible smoothstep supporting BOTH e0 < e1 and reversed e0 > e1!"""
    denom = e1 - e0
    if np.ndim(denom) == 0:
        if abs(float(denom)) < 1e-6:
            return np.where(x >= e1, 1.0, 0.0).astype(np.float32)
        t = np.clip((x - e0) / denom, 0.0, 1.0)
    else:
        safe_d = np.where(np.abs(denom) < 1e-6, 1e-6, denom)
        t = np.clip((x - e0) / safe_d, 0.0, 1.0)
    return (t * t * (3.0 - 2.0 * t)).astype(np.float32)


def hash2(ix, iy, seed=0.0):
    n = np.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123
    return (n - np.floor(n)).astype(np.float32)


def value_noise(x, y, seed=0.0):
    ix = np.floor(x)
    iy = np.floor(y)
    fx = x - ix
    fy = y - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    a = hash2(ix, iy, seed)
    b = hash2(ix + 1.0, iy, seed)
    c = hash2(ix, iy + 1.0, seed)
    d = hash2(ix + 1.0, iy + 1.0, seed)
    return (a * (1.0 - ux) + b * ux) * (1.0 - uy) + (c * (1.0 - ux) + d * ux) * uy


def fbm2(x, y, octaves=4, seed=0.0):
    amp = 0.5
    freq = 1.0
    acc = np.zeros_like(x, dtype=np.float32)
    for o in range(octaves):
        acc += amp * value_noise(x * freq, y * freq, seed + o * 13.7)
        freq *= 2.03
        amp *= 0.5
    return acc


def voronoi_plates(gx, gy, jitter_map, stagger_map=0.5, wrap_y=None, seed=1.0):
    """
    Seamless 3x3 polygonal Voronoi cell solver with discrete odd-row brick/hex stagger
    so every plate has crisp straight/polygonal reptilian shield facets (zero sine-wave wobble!).
    """
    ix0 = np.floor(gx)
    iy0 = np.floor(gy)
    f1 = np.full_like(gx, 1e9, dtype=np.float32)
    f2 = np.full_like(gx, 1e9, dtype=np.float32)
    best_dx = np.zeros_like(gx, dtype=np.float32)
    best_dy = np.zeros_like(gx, dtype=np.float32)
    best_id = np.zeros_like(gx, dtype=np.float32)

    for ox in (-1, 0, 1):
        for oy in (-1, 0, 1):
            cx = ix0 + ox
            cy = iy0 + oy
            cy_hash = np.mod(cy, wrap_y) if wrap_y is not None else cy
            rx = hash2(cx, cy_hash, seed + 1.1)
            ry = hash2(cx, cy_hash, seed + 5.7)
            row_off = (np.mod(cy_hash, 2.0) * 0.5) * stagger_map
            px = cx + 0.5 + row_off + (rx - 0.5) * jitter_map
            py = cy + 0.5 + (ry - 0.5) * jitter_map
            dx = gx - px
            dy = gy - py
            d = np.sqrt(dx * dx + dy * dy + 1e-8)
            better1 = d < f1
            better2 = (~better1) & (d < f2)
            f2 = np.where(better1, f1, np.where(better2, d, f2))
            f1 = np.where(better1, d, f1)
            best_dx = np.where(better1, dx, best_dx)
            best_dy = np.where(better1, dy, best_dy)
            cid = hash2(cx, cy_hash, seed + 19.3)
            best_id = np.where(better1, cid, best_id)

    return f1, (f2 - f1), best_dx, best_dy, best_id


def height_to_normal(h, strength_x=6.0, strength_y=6.0, wrap_y=False):
    if wrap_y:
        hy_p = np.roll(h, -1, axis=0)
        hy_m = np.roll(h, 1, axis=0)
    else:
        hy_p = np.vstack([h[1:, :], h[-1:, :]])
        hy_m = np.vstack([h[:1, :], h[:-1, :]])
    hx_p = np.hstack([h[:, 1:], h[:, -1:]])
    hx_m = np.hstack([h[:, :1], h[:, :-1]])
    dx = (hx_p - hx_m) * 0.5 * strength_x
    dy = (hy_p - hy_m) * 0.5 * strength_y
    nx = -dx
    ny = -dy
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    out = np.ones((h.shape[0], h.shape[1], 4), dtype=np.float32)
    out[:, :, 0] = nx * inv * 0.5 + 0.5
    out[:, :, 1] = ny * inv * 0.5 + 0.5
    out[:, :, 2] = nz * inv * 0.5 + 0.5
    return out


def generate_head_plates():
    """
    Single seamless anatomically graded Voronoi plate lattice for titanoboa_head.glb:
      u in [0..1] = snout tip (0) -> occipital neck collar (1)
      v in [0..1] = dorsal midline (0/1), left cheek (0.25), chin/ventral (0.5), right cheek (0.75)
    """
    W, H = 1024, 512
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    u = np.broadcast_to(u, (H, W)).copy()
    v = np.broadcast_to(v, (H, W)).copy()

    # Cheek coordinate: 0 at crown midline, 0.25 at eye/cheek, 0.5 at chin/lip bottom
    cheek = np.abs(np.mod(v + 0.5, 1.0) - 0.5)

    # Organic low-frequency warp so plates have biological flow (wraps seamlessly in v!)
    ang_v = v * math.tau
    sv, cv = np.sin(ang_v), np.cos(ang_v)
    wx = (fbm2(u * 5.0 + sv * 0.8, cv * 0.8 + u * 2.2, 3, 2.0) - 0.5) * 0.025
    wy = (fbm2(u * 5.0 + cv * 0.9 + 4.1, sv * 0.9 + 2.7, 3, 9.0) - 0.5) * 0.014

    # Smooth longitudinal scale size gradient matching C1.jpg real boa proportions:
    # medium-large snout & lip shields -> dense interlocking temporal/occipital scales seamlessly matching body neck!
    u_grad = 16.5 * u + 16.5 * np.power(u, 1.85)
    labial = smoothstep_np(0.24, 0.32, cheek) * smoothstep_np(0.47, 0.40, cheek) * smoothstep_np(0.74, 0.42, u)
    gx = u_grad * (1.0 - 0.22 * labial) + wx * 12.0
    gy = (v + wy) * 32.0

    # Smooth spatial jitter & discrete hex stagger: neat rectangular supralabial plates -> organic faceted cranial shields!
    jitter = (0.62 - 0.38 * labial).astype(np.float32)
    stagger = (0.90 - 0.70 * labial).astype(np.float32)
    f1, edge, dx, dy, cell_id = voronoi_plates(gx, gy, jitter, stagger, wrap_y=32.0, seed=17.0)

    # Domed beveled plate profile + posterior imbrication (raised rear edge +x, tucked anterior root -x)
    bevel = smoothstep_np(0.015, 0.21, edge)
    dome = np.sqrt(np.clip(1.0 - f1 * f1 * 1.05, 0.0, 1.0))
    imbricate = smoothstep_np(-0.42, 0.38, dx)
    # Longitudinal median keel ridge appearing smoothly on rear head/neck scales (u > 0.38) & off the smooth lip shields!
    keel_amt = smoothstep_np(0.32, 0.76, u) * (1.0 - labial * 0.85)
    keel = smoothstep_np(0.24, 0.0, np.abs(dy)) * smoothstep_np(-0.30, 0.28, dx) * keel_amt * 0.24

    height = bevel * (0.46 + 0.36 * dome + 0.18 * imbricate + keel)

    # Smooth broad rostral nose shield near very front snout tip (u < 0.085 -> eliminates starburst pole pinch!)
    rostral_cap = smoothstep_np(0.088, 0.012, u)
    rostral_grain = fbm2(u * 40.0 + sv * 2.2, cv * 2.2 + u * 18.0, 3, 47.0)
    height = height * (1.0 - rostral_cap * 0.82) + (0.68 + 0.16 * rostral_grain) * (rostral_cap * 0.82)

    # Weathered keratin pebble grain, micro-pits & fine natural scratches across large snout shields (C1.jpg!)
    grain = fbm2(u * 95.0 + sv * 3.5, cv * 3.5 + u * 28.0, 3, 61.0)
    pebble = value_noise(u * 180.0 + sv * 7.0, cv * 7.0 + u * 55.0, 83.0)
    scratches = smoothstep_np(0.76, 0.90, fbm2(u * 42.0 + v * 16.0, v * 20.0 - u * 14.0, 2, 77.0))
    height = np.clip(height * (0.86 + 0.16 * grain + 0.08 * pebble) - scratches * 0.075, 0.0, 1.0)

    # Soft natural shaded keratin folds (never black comic-book tile grout!) + per-plate ID + micro-wear
    raw_cav = smoothstep_np(0.012, 0.22, edge) * (0.76 + 0.24 * height)
    cavity = np.clip(0.24 + 0.76 * (raw_cav * (1.0 - rostral_cap * 0.85) + rostral_cap * 0.85), 0.0, 1.0)
    wear = np.clip(0.26 + 0.38 * cell_id + 0.24 * grain + 0.16 * pebble + 0.14 * scratches, 0.0, 1.0)

    save_png(os.path.join(TEX_DIR, "head_plates.png"), np.stack([height, cavity, cell_id, wear], axis=-1))
    save_png(os.path.join(TEX_DIR, "head_nor.png"), height_to_normal(height, strength_x=7.4, strength_y=5.4, wrap_y=True))


def generate_fern_atlas():
    """
    Botanical pinnate Paleocene Cyathea / Blechnum cloud-forest fern frond (1024x1024 RGBA sRGB + linear normal).
    UV: u in [0..1] (0.5 = central rachis), v in [0..1] (0 = frond base, 1 = tapered acuminate tip).
    """
    N = 1024
    u = np.linspace(0.0, 1.0, N, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, N, dtype=np.float32)[:, None]
    u = np.broadcast_to(u, (N, N)).copy()
    v = np.broadcast_to(v, (N, N)).copy()

    cx = 0.5 + np.sin(v * 3.8) * 0.012 * v
    dx = u - cx
    ax = np.abs(dx)
    side = np.sign(dx + 1e-7)

    # Classic lush tapered fern silhouette (widest around v=0.35, long graceful pointed tip at v=0.98)
    env = np.power(np.clip(np.sin(np.power(v, 0.78) * math.pi), 0.0, 1.0), 0.62) * 0.47
    env *= smoothstep_np(0.02, 0.11, v)

    # Woody central rachis stem
    stem_w = 0.014 * (1.0 - v * 0.76) + 0.0022
    stem_mask = smoothstep_np(stem_w * 1.30, stem_w * 0.45, ax) * smoothstep_np(0.985, 0.94, v) * smoothstep_np(0.0, 0.03, v)

    # Alternating curved pinnae (leaflets) sweeping gently upward toward frond tip!
    v_warped = v + 0.22 * v * v
    n_pairs = 25.0
    curve = (ax / np.maximum(env, 0.10)) * 0.085 * (1.0 - 0.35 * v) + np.power(np.clip(ax / np.maximum(env, 0.10), 0.0, 1.2), 1.6) * 0.045
    pinna_coord = (v_warped - curve) * n_pairs + np.where(side > 0, 0.0, 0.44)
    p_idx = np.floor(pinna_coord)
    p_frac = pinna_coord - p_idx - 0.5

    p_rnd = hash2(p_idx, side + 3.0, 17.0)
    pinna_len = env * (0.86 + 0.22 * p_rnd)
    t_along = np.clip(ax / np.maximum(pinna_len, 1e-4), 0.0, 1.4)

    # Individually sculpted leaflet outline cleanly attached to rachis!
    serrate = 0.072 * np.sin(t_along * 26.0) * smoothstep_np(0.06, 0.24, t_along) * smoothstep_np(0.96, 0.72, t_along)
    p_half_w = 0.35 * np.power(np.clip(1.0 - t_along, 0.0, 1.0), 0.50) * smoothstep_np(0.0, 0.015, t_along) + serrate
    pinna_mask = smoothstep_np(p_half_w + 0.042, p_half_w - 0.042, np.abs(p_frac)) * smoothstep_np(1.01, 0.95, t_along) * smoothstep_np(0.04, 0.08, v)
    alpha = np.clip(np.maximum(stem_mask, pinna_mask), 0.0, 1.0)

    # Raised leaflet midvein + fine chevron lateral veins + rounded central rachis
    pinna_midvein = np.exp(-((p_frac / 0.052) ** 2)) * np.clip(1.0 - t_along, 0.0, 1.0) * 0.48 * pinna_mask
    chevron_veins = (0.5 + 0.5 * np.sin((t_along * 26.0 - np.abs(p_frac) * 10.0) * math.pi)) * 0.18 * pinna_mask
    stem_h = np.sqrt(np.clip(1.0 - (ax / np.maximum(stem_w, 1e-4)) ** 2, 0.0, 1.0)) * 0.95 * stem_mask
    leaf_h = np.clip(0.32 * pinna_mask + pinna_midvein + chevron_veins + stem_h, 0.0, 1.0)

    # Natural muted Paleocene viridian-olive sRGB albedo (never neon!) + sunlit tip lift + woody brown rachis
    var_n = fbm2(u * 8.0, v * 10.0, 3, 33.0)
    tip_age = smoothstep_np(0.76, 0.99, t_along) * smoothstep_np(0.54, 0.84, var_n)
    r = 0.23 + 0.11 * var_n + 0.07 * v + 0.18 * tip_age
    g = 0.36 + 0.15 * var_n + 0.08 * v - 0.04 * tip_age
    b = 0.15 + 0.06 * var_n + 0.03 * tip_age
    # Brighter chartreuse-olive leaflet midvein & brownish central rachis
    r = r * (1.0 - stem_mask * 0.75) + 0.30 * stem_mask * 0.75 + pinna_midvein * 0.09
    g = g * (1.0 - stem_mask * 0.75) + 0.28 * stem_mask * 0.75 + pinna_midvein * 0.12
    b = b * (1.0 - stem_mask * 0.75) + 0.14 * stem_mask * 0.75

    save_png(os.path.join(TEX_DIR, "fern_atlas.png"), np.stack([r, g, b, alpha], axis=-1))
    save_png(os.path.join(TEX_DIR, "fern_nor.png"), height_to_normal(leaf_h, strength_x=7.5, strength_y=7.5, wrap_y=False))


def generate_moss_tuft():
    """
    512x512 branching cloud-forest hanging lichen & velvety moss tufts (sRGB RGBA).
    v=1 is attachment top, v=0 is wispy frayed tips.
    """
    N = 512
    u = np.linspace(0.0, 1.0, N, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, N, dtype=np.float32)[:, None]
    u = np.broadcast_to(u, (N, N)).copy()
    v = np.broadcast_to(v, (N, N)).copy()

    drop = 1.0 - v
    acc = np.zeros((N, N), dtype=np.float32)
    fine_n = fbm2(u * 42.0, v * 28.0, 4, 103.0)
    for k in range(22):
        u0 = 0.08 + (k / 21.0) * 0.84 + (hash2(k, 1.0, 5.0) - 0.5) * 0.05
        len_k = 0.28 + hash2(k, 2.0, 5.0) * 0.68
        freq = 4.0 + hash2(k, 3.0, 5.0) * 7.5
        phase = hash2(k, 4.0, 5.0) * 6.28
        wiggle = (fine_n - 0.5) * 0.032
        center = u0 + np.sin(drop * freq + phase) * 0.028 * np.sqrt(drop + 0.04) + wiggle
        dist = np.abs(u - center)
        within = smoothstep_np(len_k, len_k - 0.22, drop) * smoothstep_np(0.0, 0.04, drop)
        # Ultra-fine wispy hanging cloud-forest moss/lichen filaments + irregular mossy tufts (B1.jpg!)
        strand = smoothstep_np(0.0055, 0.0012, dist) * within
        tufts = smoothstep_np(0.024 * (1.0 - drop * 0.48), 0.002, dist) * smoothstep_np(0.42, 0.72, fine_n) * within
        acc = np.maximum(acc, np.maximum(strand, tufts * 0.92))

    wisp = fbm2(u * 28.0, v * 22.0, 3, 91.0)
    alpha = smoothstep_np(0.22, 0.52, acc * (0.65 + 0.60 * wisp))
    r = 0.25 + 0.14 * wisp + 0.05 * drop
    g = 0.34 + 0.16 * wisp + 0.04 * drop
    b = 0.18 + 0.08 * wisp
    save_png(os.path.join(TEX_DIR, "moss_tuft.png"), np.stack([r, g, b, alpha], axis=-1))


if __name__ == "__main__":
    generate_head_plates()
    generate_fern_atlas()
    generate_moss_tuft()
