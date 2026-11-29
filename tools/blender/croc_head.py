"""
SERPENT LAB - Hero-grade dyrosaurid head (public/models/croc_head.glb + public/tex/croc_head.png)

Replaces the 2-loft stub head of dyrosaurid.glb (needle snout, uniform grid shader) with a sculpted crocodylian
skull matched to docs/art/frames/E1.jpg:
  - CrocSkull: square flat cranial table, raised orbit turrets with lids carved around the eyeball, ear-flap slit,
    jaw-adductor cheeks, festooned lip line (maxillary + premaxillary bulges, notch for the 4th lower tooth),
    nasal dome with crescent nostrils, vaulted palate (mouth roof).
  - CrocLowerJaw: hinged at the quadrate (node origin = pivot, rotation.x opens), deep throat, mouth floor.
  - Interdigitating conical recurved teeth (both rows visible with the mouth shut, as in the board), eyes.
  - Fine detail baked into a 2048x1024 map from the real 3D surface (isotropic in metres, no UV stretch):
    R height (+-4 mm), G tone, B cavity/groove, A sensory-pit / pigment spots.
    Left half = skull (u = along, v = around), right half = jaw.
  - COLOR_0: R baked AO, G mouth mucosa, B ventral (throat / chin), A 1.

Head-local frame (glTF): +Z forward (occiput z = 0, snout tip z = 0.685), +Y up, +X left.

Run: /Users/joeasare/.local/bin/blender -b -P tools/blender/croc_head.py
"""
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_GLB = os.path.join(ROOT_DIR, "public", "models", "croc_head.glb")
OUT_TEX = os.path.join(ROOT_DIR, "public", "tex", "croc_head.png")

Z0, ZT = -0.085, 0.685          # skull loft range
JZ0, JZT = -0.115, 0.672        # jaw loft range
PIVOT = np.array([0.0, -0.048, -0.035])
EYE_Z, EYE_X, EYE_R = 0.205, 0.066, 0.0215
H_RANGE = 0.004                 # height map +-4 mm


# ----------------------------------------------------------------------------- helpers
def gltf_v(x, y, z):
    return Vector((x, -z, y))


def sstep(e0, e1, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def gauss(x, s):
    return np.exp(-(np.asarray(x, dtype=np.float64) / s) ** 2)


def pchip(xs, ys):
    """Monotone cubic (Fritsch-Carlson) interpolant over a table -> smooth profile without overshoot."""
    xs = np.asarray(xs, dtype=np.float64)
    ys = np.asarray(ys, dtype=np.float64)
    h = np.diff(xs)
    d = np.diff(ys) / h
    m = np.zeros_like(ys)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(xs) - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        x = np.clip(np.asarray(x, dtype=np.float64), xs[0], xs[-1])
        i = np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2)
        t = (x - xs[i]) / h[i]
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
                + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1])
    return f


# Half-width at the lip line: square cheeks, taper past the orbits, maxillary festoon (z~0.33),
# constriction (z~0.54) then the premaxillary rosette (z~0.61), rounded tip.
_hw = pchip([Z0, 0.0, 0.07, 0.15, 0.23, 0.30, 0.345, 0.42, 0.50, 0.545, 0.60, 0.635, 0.66, 0.676, ZT],
            [0.162, 0.172, 0.171, 0.158, 0.138, 0.124, 0.121, 0.109, 0.096, 0.086, 0.091, 0.085, 0.067, 0.041, 0.0])
# Dorsal height above the lip line
_ht = pchip([Z0, 0.0, 0.10, 0.18, 0.26, 0.36, 0.50, 0.58, 0.635, 0.665, ZT],
            [0.118, 0.116, 0.108, 0.096, 0.080, 0.066, 0.052, 0.048, 0.056, 0.040, 0.0])
# Lower-jaw depth below its top edge
_dj = pchip([JZ0, -0.03, 0.05, 0.15, 0.30, 0.45, 0.58, 0.64, JZT],
            [0.060, 0.112, 0.118, 0.096, 0.062, 0.047, 0.041, 0.034, 0.0])


def tip_round(z, zt, r):
    """Rounds the loft to a point at zt over the last r metres (circle profile)."""
    q = np.clip((np.asarray(z) - (zt - r)) / r, 0.0, 1.0)
    return np.sqrt(np.maximum(0.0, 1.0 - q * q))


def hw(z):
    return _hw(z) * tip_round(z, ZT, 0.03) / np.maximum(1e-6, tip_round(np.minimum(z, ZT - 0.03), ZT, 0.03))


def yl(z):
    """Lip line: dips at the two festoons (big teeth), notch for the lower 4th tooth, rises behind the mouth."""
    z = np.asarray(z, dtype=np.float64)
    return (-0.012 - 0.007 * gauss(z - 0.33, 0.04) - 0.006 * gauss(z - 0.605, 0.028)
            + 0.006 * gauss(z - 0.545, 0.013) - 0.024 * sstep(0.02, -0.06, z))


def ht(z):
    return _ht(z) * tip_round(z, ZT, 0.03)


def hwj(z):
    z = np.asarray(z, dtype=np.float64)
    back = 0.150 * sstep(JZ0 - 0.01, 0.0, z)
    w = np.where(z < 0.0, back + (hw(np.maximum(z, 0.0)) * 0.955 - back) * sstep(-0.05, 0.0, z), hw(np.minimum(z, ZT)) * 0.955)
    return w * tip_round(z, JZT, 0.028) / np.maximum(1e-6, tip_round(np.minimum(z, JZT - 0.028), JZT, 0.028))


def ylj(z):
    z = np.asarray(z, dtype=np.float64)
    return yl(np.clip(z, Z0, ZT)) - 0.0035 - 0.02 * sstep(0.0, -0.1, z)


def dj(z):
    return _dj(z) * tip_round(z, JZT, 0.028)


def eye_centre(side):
    z = EYE_Z
    return np.array([side * EYE_X, float(yl(z) + ht(z)) + 0.0, z])


EYE_LOOK = [np.array([s * 0.86, 0.44, 0.26]) / np.linalg.norm([0.86, 0.44, 0.26]) for s in (1.0, -1.0)]


def skull_section(z, th):
    """Vectorised upper-skull surface: th = 0 palate centre (seam), pi = dorsal midline. Returns x, y."""
    z = np.asarray(z, dtype=np.float64)
    th = np.asarray(th, dtype=np.float64)
    c = -np.cos(th)          # +1 dorsal, -1 palate
    s = np.sin(th)
    sg = np.where(s >= 0, 1.0, -1.0)
    sa = np.abs(s)
    W, H, Y = hw(z), ht(z), yl(z)
    # flatter, squarer cranial table behind the orbits; rounder snout
    qexp = 0.30 + 0.28 * sstep(0.10, 0.30, z)
    top = c >= 0
    cp = np.maximum(c, 0.0)
    yt = cp ** qexp
    x_top = W * sa ** 0.62 * (1.0 - 0.20 * yt)
    y_top = Y + H * yt
    # palate: vaulted mouth roof just inside the lip
    cn = np.maximum(-c, 0.0)
    x_bot = W * sa ** 0.45 * 0.985
    y_bot = Y - 0.002 + (0.010 + 0.006 * sstep(0.1, 0.4, z)) * cn ** 0.8 * sstep(0.0, 0.05, z)
    x = np.where(top, x_top, x_bot) * sg
    y = np.where(top, y_top, y_bot)
    ax = np.abs(x)
    # ---- macro sculpt (dorsal half only)
    dors = sstep(0.0, 0.25, c)
    # orbit turrets
    tur = gauss(z - EYE_Z, 0.05) * gauss(ax - EYE_X, 0.042)
    y = y + 0.015 * tur * dors
    # interorbital trough and skull-table rear rim
    y = y - 0.006 * gauss(z - 0.2, 0.04) * gauss(ax, 0.022) * dors
    y = y + 0.006 * gauss(z - 0.005, 0.012) * sstep(0.4, 0.9, c)
    # squamosal horns at the back corners of the cranial table
    y = y + 0.010 * gauss(z - 0.03, 0.03) * gauss(ax - 0.125, 0.03) * dors
    # ear-flap slit along the side of the cranial table
    ear = gauss(z - 0.11, 0.028) * gauss(c - 0.62, 0.07) * sstep(0.05, 0.08, z)
    y = y - 0.0045 * ear
    # jaw-adductor cheeks
    cheek = gauss(z - 0.03, 0.06) * gauss(c - 0.15, 0.35)
    x = x + sg * 0.012 * cheek
    # nasal dome + crescent nostrils
    y = y + 0.007 * gauss(z - 0.634, 0.022) * gauss(ax, 0.032) * dors
    nos = gauss(z - 0.640, 0.0065) * gauss(ax - 0.0115, 0.0052) * dors
    y = y - 0.0065 * nos
    # faint pre-orbital ridges running down the snout
    y = y + 0.0028 * gauss(ax - 0.034, 0.009) * sstep(0.25, 0.32, z) * (1 - sstep(0.46, 0.54, z)) * dors
    return x, y


def jaw_section(z, th):
    """Lower jaw in skull space: th = 0 throat centre (seam), pi = mouth floor (tongue)."""
    z = np.asarray(z, dtype=np.float64)
    th = np.asarray(th, dtype=np.float64)
    c = -np.cos(th)          # +1 mouth floor, -1 throat
    s = np.sin(th)
    sg = np.where(s >= 0, 1.0, -1.0)
    sa = np.abs(s)
    W, D, Y = hwj(z), dj(z), ylj(z)
    top = c >= 0
    cp, cn = np.maximum(c, 0.0), np.maximum(-c, 0.0)
    x_top = W * sa ** 0.40 * 0.97
    y_top = Y - (0.005 + 0.010 * sstep(0.05, 0.25, z)) * cp ** 0.7 * sstep(-0.02, 0.05, z)
    x_bot = W * sa ** 0.72
    y_bot = Y - D * cn ** 0.62
    x = np.where(top, x_top, x_bot) * sg
    y = np.where(top, y_top, y_bot)
    # mandibular fenestra bulge / angular flare at the back
    flare = gauss(z - 0.0, 0.07) * gauss(c + 0.35, 0.4)
    x = x + sg * 0.008 * flare
    # dentary bulge under the enlarged lower teeth
    x = x + sg * 0.004 * gauss(z - 0.55, 0.025) * gauss(c + 0.1, 0.3)
    return x, y


# ----------------------------------------------------------------------------- 3D voronoi (numpy)
def hash3(ix, iy, iz, seed):
    n = np.sin(ix * 127.1 + iy * 311.7 + iz * 74.7 + seed * 19.19) * 43758.5453123
    return n - np.floor(n)


def voronoi3(p, cell, seed=0.0, jitter=0.85):
    """p: (N,3) metres. Returns F1, F2 (metres) and the random id of the nearest cell."""
    q = p / cell
    base = np.floor(q)
    f1 = np.full(len(p), 1e9)
    f2 = np.full(len(p), 1e9)
    rid = np.zeros(len(p))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = base + np.array([dx, dy, dz])
                jx = hash3(c[:, 0], c[:, 1], c[:, 2], seed + 1.0)
                jy = hash3(c[:, 0], c[:, 1], c[:, 2], seed + 2.0)
                jz = hash3(c[:, 0], c[:, 1], c[:, 2], seed + 3.0)
                fp = c + 0.5 + (np.stack([jx, jy, jz], 1) - 0.5) * jitter
                d = np.linalg.norm(fp - q, axis=1)
                closer = d < f1
                f2 = np.where(closer, f1, np.minimum(f2, d))
                rid = np.where(closer, hash3(c[:, 0], c[:, 1], c[:, 2], seed + 7.0), rid)
                f1 = np.where(closer, d, f1)
    return f1 * cell, f2 * cell, rid


def vnoise3(p, scale, seed=0.0):
    q = p * scale
    i = np.floor(q)
    f = q - i
    u = f * f * (3 - 2 * f)
    acc = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (u[:, 0] if dx else 1 - u[:, 0]) * (u[:, 1] if dy else 1 - u[:, 1]) * (u[:, 2] if dz else 1 - u[:, 2])
                acc = acc + w * hash3(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return acc


def fbm3(p, scale, octaves=4, seed=0.0):
    a, s, t = 0.5, scale, 0.0
    for k in range(octaves):
        t = t + a * vnoise3(p, s, seed + k * 3.1)
        a *= 0.5
        s *= 2.03
    return t


# ----------------------------------------------------------------------------- detail maps
def skull_detail(z, th):
    x, y = skull_section(z, th)
    P = np.stack([x, y, z], 1)
    c = -np.cos(th)
    dors = sstep(0.35, 0.6, c)
    side = (1 - dors) * sstep(-0.05, 0.05, c)
    pal = sstep(0.0, -0.1, c)
    # rugose pitted dermal bone on the skull table & snout top
    f1, f2, r1 = voronoi3(P, 0.0085, 1.0)
    pits = -0.0016 * (1 - sstep(0.0, 0.55, f1 / 0.0085)) * (0.5 + 0.5 * r1)
    rug = 0.0006 * sstep(0.0, 0.002, f2 - f1)
    verm = 0.0007 * (fbm3(P, 160.0, 3, 4.0) - 0.5)
    h_d = pits + rug + verm
    # small polygonal scales + sensory pits on the sides
    g1, g2, r2 = voronoi3(P, 0.0062, 11.0, 0.9)
    groove = 1 - sstep(0.0003, 0.0011, g2 - g1)
    dome = 0.0005 * (1 - (g1 / 0.0062) ** 2)
    iso_on = (r2 > 0.55) * sstep(0.12, 0.4, side + 0.3 * (1 - sstep(0.0, 0.3, np.abs(c))))
    iso = gauss(g1, 0.0011) * iso_on
    h_s = dome - 0.0011 * groove - 0.0005 * iso
    # palate rugae
    h_p = 0.0005 * np.sin(z * 260.0 + 3.0 * vnoise3(P, 90.0, 2.0)) * sstep(0.08, 0.2, z)
    h = h_d * dors + h_s * side + h_p * pal
    cav = np.clip(groove * side + (1 - sstep(0.0, 0.5, f1 / 0.0085)) * dors * 0.8, 0, 1)
    tone = np.clip(0.55 * r2 * side + 0.55 * r1 * dors + 0.45 * fbm3(P, 22.0, 3, 9.0), 0, 1)
    spot = np.clip(iso * 0.9 + 0.6 * sstep(0.56, 0.72, fbm3(P, 30.0, 4, 5.0)) * side, 0, 1)
    return h, tone, cav, spot


def jaw_detail(z, th):
    x, y = jaw_section(z, th)
    P = np.stack([x, y, z], 1)
    c = -np.cos(th)
    throat = sstep(-0.55, -0.8, c)
    side = (1 - throat) * sstep(0.0, -0.1, c)
    tongue = sstep(0.0, 0.1, c)
    g1, g2, r2 = voronoi3(P, 0.0062, 21.0, 0.9)
    groove = 1 - sstep(0.0003, 0.0011, g2 - g1)
    dome = 0.0005 * (1 - (g1 / 0.0062) ** 2)
    iso = gauss(g1, 0.0011) * (r2 > 0.45)
    h_s = dome - 0.0011 * groove - 0.0005 * iso
    # gular plates: transverse rows of rectangular scales (metres along the throat surface)
    arc = np.abs(x) / 0.016
    rows = (z - 0.0) / (0.016 + 0.01 * sstep(0.5, 0.0, z))
    gx = np.abs(np.mod(arc + 0.5 * np.mod(np.floor(rows), 2.0), 1.0) - 0.5)
    gy = np.abs(np.mod(rows, 1.0) - 0.5)
    plate_groove = np.maximum(sstep(0.40, 0.49, gx), sstep(0.40, 0.49, gy))
    h_g = -0.0009 * plate_groove + 0.0003 * (1 - gy * 2)
    h_t = 0.0003 * (fbm3(P, 300.0, 2, 3.0) - 0.5)
    h = h_s * side + h_g * throat + h_t * tongue
    cav = np.clip(groove * side + plate_groove * throat, 0, 1)
    tone = np.clip(0.6 * r2 + 0.4 * fbm3(P, 22.0, 3, 19.0), 0, 1)
    spot = np.clip(iso * side * 0.9 + 0.55 * sstep(0.58, 0.74, fbm3(P, 30.0, 4, 15.0)) * side, 0, 1)
    return h, tone, cav, spot


def bake_map():
    W, H = 2048, 1024
    img = np.zeros((H, W, 4), dtype=np.float32)
    v = (np.arange(H) + 0.5) / H
    u = (np.arange(1024) + 0.5) / 1024
    U, V = np.meshgrid(u, v)
    U, V = U.ravel(), V.ravel()
    th = V * 2 * np.pi
    # skull (left half), jaw (right half)
    for half, (zA, zB, fn) in enumerate(((Z0, ZT, skull_detail), (JZ0, JZT, jaw_detail))):
        z = zA + U * (zB - zA)
        h, tone, cav, spot = fn(z, th)
        blk = np.stack([np.clip(h / H_RANGE * 0.5 + 0.5, 0, 1), tone, cav, spot], 1).reshape(H, 1024, 4)
        img[:, half * 1024:(half + 1) * 1024] = blk
    # OpenGL row order: row 0 = v 0 (bottom). meshgrid rows run v ascending -> already bottom-up for Blender pixels
    im = bpy.data.images.new("croc_head", width=W, height=H, alpha=True)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(img.ravel())
    im.filepath_raw = OUT_TEX
    im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)
    print(f"Wrote {OUT_TEX} ({W}x{H})")


# ----------------------------------------------------------------------------- meshes
def loft(name, n_len, n_rad, z0, z1, section, uv_u0, uv_u1, carve=None, offset=np.zeros(3), z_bias=1.0):
    """Closed loft with shared seam vertices (no shading seam) and per-loop UVs (u along, v around)."""
    t = np.linspace(0.0, 1.0, n_len) ** z_bias
    zs = z0 + t * (z1 - z0)
    th = np.arange(n_rad) / n_rad * 2 * np.pi
    Z, TH = np.meshgrid(zs, th, indexing="ij")
    x, y = section(Z.ravel(), TH.ravel())
    P = np.stack([x, y, Z.ravel()], 1)
    if carve is not None:
        P = carve(P)
    P = P - offset
    bm = bmesh.new()
    verts = [bm.verts.new(gltf_v(*p)) for p in P]
    tip = P[-n_rad:].mean(0)
    back = P[:n_rad].mean(0)
    vb = bm.verts.new(gltf_v(*(back - np.array([0, 0, 0.006]))))
    vt = bm.verts.new(gltf_v(*tip))
    for i in range(n_len - 1):
        for k in range(n_rad):
            k1 = (k + 1) % n_rad
            a, b, c2, d = i * n_rad + k, i * n_rad + k1, (i + 1) * n_rad + k1, (i + 1) * n_rad + k
            bm.faces.new((verts[a], verts[b], verts[c2], verts[d]))
    for k in range(n_rad):
        k1 = (k + 1) % n_rad
        bm.faces.new((verts[k1], verts[k], vb))
        bm.faces.new((verts[(n_len - 1) * n_rad + k], verts[(n_len - 1) * n_rad + k1], vt))
    bm.normal_update()
    centre = gltf_v(*(P.mean(0)))
    if sum(f.normal.dot(f.calc_center_median() - centre) for f in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    # rebuild UVs in mesh space: grid vertex index -> (t, v); seam corners take v=1
    mesh.uv_layers.new(name="UVMap")
    nl = len(mesh.loops)
    vidx = np.empty(nl, dtype=np.int64)
    mesh.loops.foreach_get("vertex_index", vidx)
    loop_poly = np.zeros(nl, dtype=np.int64)
    for p in mesh.polygons:
        loop_poly[p.loop_start:p.loop_start + p.loop_total] = p.index
    uv = np.zeros((nl, 2), dtype=np.float32)
    ngrid = n_len * n_rad
    poly_has_k0 = {}
    for p in mesh.polygons:
        ks = [mesh.loops[li].vertex_index for li in range(p.loop_start, p.loop_start + p.loop_total)]
        kk = [vi % n_rad for vi in ks if vi < ngrid]
        poly_has_k0[p.index] = (0 in kk) and (n_rad - 1 in kk)
    for li in range(nl):
        vi = vidx[li]
        if vi < ngrid:
            i, k = divmod(vi, n_rad)
            vv = k / n_rad
            if k == 0 and poly_has_k0[loop_poly[li]]:
                vv = 1.0
            uv[li] = (t[i], vv)
        else:
            # cap centres: average of the ring
            uv[li] = (0.0 if vi == ngrid else 1.0, 0.5)
    uv[:, 0] = uv_u0 + uv[:, 0] * (uv_u1 - uv_u0)
    mesh.uv_layers.active.data.foreach_set("uv", uv.ravel())
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj, P


def carve_eyes(P):
    """Sink the skin under the eyeball inside an almond lid aperture; keep a lid rim around it."""
    P = P.copy()
    for side_i, side in enumerate((1.0, -1.0)):
        E = eye_centre(side)
        look = EYE_LOOK[side_i]
        q = P - E
        d = np.linalg.norm(q, axis=1)
        dirn = q / np.maximum(d, 1e-9)[:, None]
        near = d < EYE_R * 2.1
        # aperture: angle from the look axis, almond shaped (wider fore-aft than up-down)
        up = np.array([0.0, 1.0, 0.0]) - look * look[1]
        up /= np.linalg.norm(up)
        fw = np.cross(up, look) * side
        a_fw = dirn @ fw
        a_up = dirn @ up
        a_lk = dirn @ look
        ap = (a_fw / 0.78) ** 2 + (a_up / 0.50) ** 2
        inside = (a_lk > 0.0) & (ap < 1.0)
        # target radius: lids hug the globe (r + 2.5 mm) everywhere near; inside the aperture sink below it
        r_lid = EYE_R + 0.0018 + 0.0030 * sstep(0.6, 1.0, ap) * (a_up > 0)  # heavier upper lid (palpebral)
        r_in = EYE_R - 0.005
        target = np.where(inside, r_in + (r_lid - r_in) * sstep(0.72, 1.0, ap), r_lid)
        # only the skin around the upper / outer side of the globe forms the lids (not the head side below it)
        w = (1.0 - sstep(EYE_R * 1.15, EYE_R * 2.1, d)) * near * sstep(-0.55, -0.2, a_lk)
        newd = d + (target - d) * w
        P = np.where(near[:, None], E + dirn * newd[:, None], P)
    return P


def bake_vertex_colors(obj, mucosa_fn, ventral_fn, extra_bvh_objs=()):
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    for o in extra_bvh_objs:
        tmp = o.data.copy()
        tmp.transform(o.matrix_world)
        tmp.transform(obj.matrix_world.inverted())
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
    bvh = BVHTree.FromBMesh(bm)
    dirs = []
    n_rays = 20
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for k in range(n_rays):
        yv = (k + 0.5) / n_rays
        rr = math.sqrt(max(0.0, 1.0 - yv * yv))
        dirs.append(Vector((math.cos(golden * k) * rr, math.sin(golden * k) * rr, yv)))
    nv = len(mesh.vertices)
    ao = np.ones(nv, dtype=np.float32)
    mu = np.zeros(nv, dtype=np.float32)
    ve = np.zeros(nv, dtype=np.float32)
    for i, v in enumerate(mesh.vertices):
        p, n = v.co, v.normal.normalized()
        up = Vector((0, 0, 1)) if abs(n.z) < 0.9 else Vector((1, 0, 0))
        t1 = n.cross(up).normalized()
        t2 = n.cross(t1)
        occ = 0.0
        for d in dirs:
            hit = bvh.ray_cast(p + n * 0.0015, t1 * d.x + t2 * d.y + n * d.z, 0.12)
            if hit[0] is not None:
                occ += 1.0 - min(1.0, hit[3] / 0.12) * 0.7
        ao[i] = max(0.18, 1.0 - occ / n_rays * 0.95)
        gx, gy, gz = p.x, p.z, -p.y  # back to glTF axes
        mu[i] = mucosa_fn(gx, gy, gz)
        ve[i] = ventral_fn(gx, gy, gz)
    bm.free()
    nl = len(mesh.loops)
    vidx = np.empty(nl, dtype=np.int64)
    mesh.loops.foreach_get("vertex_index", vidx)
    col = mesh.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")
    rgba = np.stack([ao[vidx], mu[vidx], ve[vidx], np.ones(nl, np.float32)], 1)
    col.data.foreach_set("color", rgba.ravel())


def build_teeth(skull, jaw, mat):
    """Interdigitating conical recurved teeth. Upper row hangs outside the lower lip, lower row stands
    between them, so both read with the mouth shut (E1)."""
    def tooth(bm, base, axis, length, rad, side):
        axis = axis / np.linalg.norm(axis)
        ref = np.array([0.0, 0.0, 1.0]) if abs(axis[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
        e1 = np.cross(axis, ref); e1 /= np.linalg.norm(e1)
        e2 = np.cross(axis, e1)
        rings = []
        NS, NR = 7, 8
        for r in range(NS):
            u = r / (NS - 1)
            # slight backward recurve toward the tip
            ctr = base + axis * length * u + np.array([0, 0, -1.0]) * 0.18 * length * u * u
            rr = rad * (1 - u * 0.92) ** 0.75 * (1.0 if u > 0.15 else 1.0 + (0.15 - u) * 1.2) + 0.0003
            ring = []
            for k in range(NR):
                a = k / NR * 2 * np.pi
                ring.append(bm.verts.new(gltf_v(*(ctr + (e1 * np.cos(a) + e2 * np.sin(a)) * rr * np.array([1.0, 1.0, 0.85])))))
            rings.append(ring)
        tipv = bm.verts.new(gltf_v(*(base + axis * length * 1.03 + np.array([0, 0, -1.0]) * 0.2 * length)))
        for r in range(NS - 1):
            for k in range(NR):
                k1 = (k + 1) % NR
                bm.faces.new((rings[r][k], rings[r][k1], rings[r + 1][k1], rings[r + 1][k]))
        for k in range(NR):
            bm.faces.new((rings[-1][k], rings[-1][(k + 1) % NR], tipv))

    rng = np.random.default_rng(7)
    for row, (zs, parent, name) in enumerate(((np.linspace(0.06, 0.655, 19), skull, "CrocUpperTeeth"),
                                              (np.linspace(0.08, 0.645, 18), jaw, "CrocLowerTeeth"))):
        bm = bmesh.new()
        for side in (1.0, -1.0):
            for i, z in enumerate(zs):
                z = float(z + rng.uniform(-0.004, 0.004))
                if row == 0:
                    big = max(gauss(z - 0.33, 0.035), gauss(z - 0.605, 0.022))
                    L = 0.012 + 0.016 * big + 0.005 * min(1.0, z / 0.25)
                    x = float(hw(z)) * 0.95
                    base = np.array([side * x, float(yl(z)) + 0.006, z])
                    axis = np.array([side * 0.32, -1.0, 0.06])
                else:
                    big = max(gauss(z - 0.545, 0.015) * 1.2, gauss(z - 0.27, 0.04) * 0.6)
                    L = 0.011 + 0.015 * big + 0.004 * min(1.0, z / 0.25)
                    x = float(hwj(z)) * 0.975
                    base = np.array([side * x, float(ylj(z)) - 0.006, z]) - PIVOT
                    axis = np.array([side * 0.30, 1.0, 0.05])
                tooth(bm, base, axis, L, 0.0064 + 0.0045 * big, side)
        mesh = bpy.data.meshes.new(name + "Mesh")
        bm.normal_update()
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        o = bpy.data.objects.new(name, mesh)
        o.parent = parent
        bpy.context.collection.objects.link(o)
        o.data.materials.append(mat)


def build_eyes(skull, mat):
    for side_i, (suffix, side) in enumerate((("Left", 1.0), ("Right", -1.0))):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=20, radius=EYE_R)
        mesh = bpy.data.meshes.new(f"CrocEye{suffix}Mesh")
        bm.to_mesh(mesh)
        bm.free()
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        look = EYE_LOOK[side_i]
        up = np.array([0.0, 1.0, 0.0]) - look * look[1]
        up /= np.linalg.norm(up)
        fw = np.cross(up, look) * side   # forward-ish in the eye plane
        mesh.uv_layers.new(name="UVMap")
        col = mesh.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")
        nl = len(mesh.loops)
        vidx = np.empty(nl, dtype=np.int64)
        mesh.loops.foreach_get("vertex_index", vidx)
        co = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", co)
        bco = co.reshape(-1, 3)[vidx]
        g = np.stack([bco[:, 0], bco[:, 2], -bco[:, 1]], 1)  # glTF axes
        uv = np.stack([0.5 + (g @ fw) / EYE_R * 0.48, 0.5 + (g @ up) / EYE_R * 0.48], 1).astype(np.float32)
        mesh.uv_layers.active.data.foreach_set("uv", uv.ravel())
        out = np.clip((g @ look) / EYE_R * 0.5 + 0.5, 0, 1)
        rgba = np.stack([out, out, out, np.ones(nl)], 1).astype(np.float32)
        col.data.foreach_set("color", rgba.ravel())
        o = bpy.data.objects.new(f"CrocEye{suffix}", mesh)
        o.location = gltf_v(*eye_centre(side))
        o.parent = skull
        bpy.context.collection.objects.link(o)
        o.data.materials.append(mat)


def make_mat(name, rgba, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = rgba
    b.inputs["Roughness"].default_value = rough
    return m


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bake_map()
    hide = make_mat("CrocHeadHide", (0.3, 0.3, 0.24, 1), 0.5)
    teeth = make_mat("CrocTeeth", (0.84, 0.79, 0.65, 1), 0.25)
    eye = make_mat("CrocEye", (0.6, 0.55, 0.2, 1), 0.05)

    skull, _ = loft("CrocSkull", 170, 136, Z0, ZT, skull_section, 0.0015, 0.4985, carve=carve_eyes, z_bias=0.92)
    skull.data.materials.append(hide)
    jaw, _ = loft("CrocLowerJaw", 150, 104, JZ0, JZT, jaw_section, 0.5015, 0.9985, offset=PIVOT, z_bias=0.94)
    jaw.location = gltf_v(*PIVOT)
    jaw.parent = skull
    jaw.data.materials.append(hide)
    bpy.context.view_layer.update()

    build_eyes(skull, eye)
    build_teeth(skull, jaw, teeth)
    bpy.context.view_layer.update()

    eyes = [o for o in bpy.data.objects if o.name.startswith("CrocEye")]
    bake_vertex_colors(
        skull,
        # mouth roof only inside the tooth rows (the lip edge itself stays skin)
        mucosa_fn=lambda x, y, z: float(np.clip((float(yl(z)) + 0.0015 - y) / 0.004, 0, 1)) * float(sstep(0.0, 0.04, z))
        * float(sstep(0.90, 0.80, abs(x) / max(1e-4, float(hw(z))))),
        ventral_fn=lambda x, y, z: 0.0,
        extra_bvh_objs=eyes + [jaw],
    )
    bake_vertex_colors(
        jaw,
        # jaw-local coords: add the pivot back
        mucosa_fn=lambda x, y, z: float(np.clip((y + PIVOT[1] - (float(ylj(z + PIVOT[2])) - 0.003)) / 0.004, 0, 1))
        * float(sstep(0.90, 0.80, abs(x) / max(1e-4, float(hwj(z + PIVOT[2]))))),
        ventral_fn=lambda x, y, z: float(np.clip(((float(ylj(z + PIVOT[2])) - 0.03) - (y + PIVOT[1])) / 0.03, 0, 1)),
        extra_bvh_objs=[skull],
    )

    bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format="GLB", export_attributes=True, export_yup=True,
                              export_vertex_color="ACTIVE", export_all_vertex_colors=True)
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"Exported {OUT_GLB}: {tris} tris, objects {[o.name for o in bpy.data.objects if o.type == 'MESH']}")


if __name__ == "__main__":
    main()
