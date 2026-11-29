"""
SERPENT LAB — Milestone 5 Hyper-Realism Paleocene Bald-Cypress (cypress.glb) & Fallen Fungi Log (fallen_log.glb)
Upgrades over M4 (matching docs/art/frames/A1.jpg, B1.jpg, C1.jpg, F1.jpg):
  - Higher-res deeply furrowed overhanging bough (ring_n=32, deeper bark fissures & mossy burls for C1/B1 macro!)
  - Replaced uniform smooth cone root knees with 9 organically clustered, gnarly, asymmetrically bent bald-cypress
    pneumatophores with knobbly crowns & fluted root-web bases
  - Preserves exact cypress_path.json trunk & bough spline coordinates so Titanoboa climb/coil math stays calibrated!
  - Relative derived output paths

Run: /Users/joeasare/.local/bin/blender -b -P tools/blender/cypress.py [-- cypress|log]
"""
import json
import math
import os
import random
import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.noise import noise
from mathutils.bvhtree import BVHTree

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(ROOT_DIR, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)
rng = random.Random(60000000)


# --- the gorge terrain (port of gorgeHeightAt in src/world/gorge.ts; near the cypress the river bends do not apply)
CYP_WORLD = (-5.6, 0.25, -1.8)


def _ss(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def terrain_world(x, z):
    cx = 1.65 * math.sin(z * 0.085) + 0.65 * math.cos(z * 0.045)
    sl = 1.65 * 0.085 * math.cos(z * 0.085) - 0.65 * 0.045 * math.sin(z * 0.045)
    adx = abs((x - cx) / math.sqrt(1 + sl * sl))
    hw = 4.9
    bankT = _ss(hw * 0.42, hw * 1.28, adx)
    ridgeT = _ss(hw * 1.15, 22.0, adx)
    y = -1.32 + bankT * 1.95 + ridgeT * 4.8
    shoal = math.exp(-(((z - 8.2) / 4.6) ** 2)) * math.exp(-((((x - cx) + 1.4) / 5.2) ** 2))
    y += shoal * 0.84
    y += _ss(-24, -40, z) * (2.6 + math.sin(x * 0.16) * 1.2) * _ss(0.15, 0.85, bankT)
    clearK = 1 - _ss(1.2, 4.4, math.hypot(x + 6.4, z - 4.2))
    y = y * (1 - clearK * 0.65) + 0.24 * (clearK * 0.65)
    undul = math.sin(x * 0.28 + z * 0.19) * 0.22 + math.cos(x * 0.54 - z * 0.41) * 0.11 + math.sin(x * 1.15 + z * 0.92) * 0.045
    return y + undul * (0.35 + 0.65 * bankT)


def ground_local(bx, by):
    """terrain height in the cypress's Blender frame (glTF y-up: world X = x, world Z = -y)"""
    return terrain_world(bx + CYP_WORLD[0], -by + CYP_WORLD[2]) - CYP_WORLD[1]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def catmull_rom(pts, segs):
    res = []
    n = len(pts)
    for i in range(n - 1):
        p0 = pts[max(0, i - 1)]
        p1 = pts[i]
        p2 = pts[i + 1]
        p3 = pts[min(n - 1, i + 2)]
        steps = segs if i < n - 2 else segs + 1
        for s in range(steps):
            t = s / segs
            t2, t3 = t * t, t * t * t
            p = (
                p1 * (1.0 - 2.5 * t2 + 1.5 * t3)
                + p0 * (-0.5 * t + t2 - 0.5 * t3)
                + p2 * (0.5 * t + 2.0 * t2 - 1.5 * t3)
                + p3 * (-0.5 * t2 + 0.5 * t3)
            )
            res.append(p)
    return res


def add_organic_tube(bm, spine, radii, ring_n=20, flute_amp=0.0, flute_freq=6, bark_amp=0.04, cap_end=True, twist=0.35, ridge_freq=14.0, cap_start=False):
    """Sweep a deeply furrowed, fluted organic bark tube along a 3D spine."""
    n = len(spine)
    rings = []
    prev_n = Vector((1, 0, 0))
    for i in range(n):
        p = spine[i]
        t = (spine[min(n - 1, i + 1)] - spine[max(0, i - 1)]).normalized()
        if abs(t.dot(prev_n)) > 0.92:
            prev_n = Vector((0, 0, 1)) if abs(t.z) < 0.85 else Vector((1, 0, 0))
        b = t.cross(prev_n).normalized()
        nrm = b.cross(t).normalized()
        prev_n = nrm

        u = i / max(1, n - 1)
        r0 = radii[i]
        ring = []
        for j in range(ring_n):
            ang = (j / ring_n) * math.tau
            c, s = math.cos(ang), math.sin(ang)
            rad_dir = nrm * c + b * s
            flute = math.sin(ang * flute_freq + u * twist * 6.0) * flute_amp * ((1.0 - u) ** 1.4)
            flute2 = math.cos(ang * (flute_freq * 2 - 1) - u * 4.0) * flute_amp * 0.35 * ((1.0 - u) ** 1.2)
            q = p * 0.92 + rad_dir * 0.55
            # Deep sharp split-bark ridges + secondary flaky plates (breaks cylinder silhouette in B1/C1!)
            furrow = abs(math.sin(ang * ridge_freq * 0.5 + noise(q * 1.45) * 4.2 + u * 9.0))
            fissure = (furrow ** 0.72 - 0.52) * bark_amp * 1.35
            slab = noise(p * 2.2 + rad_dir * 1.4) * bark_amp * 0.55
            knot = max(0.0, noise(p * 1.15 + Vector((3.1, 7.4, 1.9))) - 0.32) * bark_amp * 2.6
            r = max(0.025, r0 * (1.0 + flute + flute2) + fissure + slab + knot)
            v = bm.verts.new(p + rad_dir * r)
            ring.append(v)
        rings.append(ring)

    for i in range(n - 1):
        rA, rB = rings[i], rings[i + 1]
        for j in range(ring_n):
            jn = (j + 1) % ring_n
            try:
                bm.faces.new((rA[j], rA[jn], rB[jn], rB[j]))
            except ValueError:
                pass
    if cap_start and len(rings) > 0:
        c0 = bm.verts.new(spine[0] - (spine[1] - spine[0]).normalized() * radii[0] * 0.2)
        first = rings[0]
        for j in range(ring_n):
            jn = (j + 1) % ring_n
            try:
                bm.faces.new((first[jn], first[j], c0))
            except ValueError:
                pass
    if cap_end and len(rings) > 0:
        c_tip = bm.verts.new(spine[-1] + (spine[-1] - spine[-2]).normalized() * radii[-1] * 0.35)
        last = rings[-1]
        for j in range(ring_n):
            jn = (j + 1) % ring_n
            try:
                bm.faces.new((last[j], last[jn], c_tip))
            except ValueError:
                pass
    return rings


def bake_ao_and_moss(obj, moss_bias=0.0):
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    bvh = BVHTree.FromBMesh(bm)

    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    if "COLOR_0" in mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes["COLOR_0"])
    col_attr = mesh.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")

    dirs = []
    n_rays = 20
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for k in range(n_rays):
        y = (k + 0.5) / n_rays
        rr = math.sqrt(max(0.0, 1.0 - y * y))
        th = golden * k
        dirs.append(Vector((math.cos(th) * rr, math.sin(th) * rr, y)))

    n_verts = len(mesh.vertices)
    v_ao = np.ones(n_verts, dtype=np.float32)
    v_moss = np.zeros(n_verts, dtype=np.float32)

    for i, v in enumerate(mesh.vertices):
        p = v.co
        n = v.normal.normalized()
        up = Vector((0, 0, 1)) if abs(n.z) < 0.92 else Vector((1, 0, 0))
        t1 = n.cross(up).normalized()
        t2 = n.cross(t1).normalized()
        occ = 0.0
        for d in dirs:
            wdir = t1 * d.x + t2 * d.y + n * d.z
            hit = bvh.ray_cast(p + n * 0.03, wdir, 2.8)
            if hit[0] is not None:
                occ += 1.0 - min(1.0, hit[3] / 2.8) * 0.72
        ao = max(0.16, min(1.0, 1.0 - (occ / n_rays) * 0.92))
        v_ao[i] = ao
        n_up = max(0.0, n.z)
        m_noise = noise(p * 0.65 + Vector((1.7, -2.3, 4.1))) * 0.5 + 0.5
        moss = max(0.0, min(1.0, (n_up * 1.18 - 0.24 + m_noise * 0.44 + moss_bias) * (0.45 + 0.55 * ao)))
        v_moss[i] = moss

    bm.free()

    n_loops = len(mesh.loops)
    v_idx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", v_idx)

    rgba = np.empty((n_loops, 4), dtype=np.float32)
    rgba[:, 0] = v_ao[v_idx]
    rgba[:, 1] = v_ao[v_idx]
    rgba[:, 2] = v_ao[v_idx]
    rgba[:, 3] = v_moss[v_idx]
    col_attr.data.foreach_set("color", rgba.ravel())

    uvs = np.empty((n_loops, 2), dtype=np.float32)
    cos_arr = np.empty(n_verts * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", cos_arr)
    pts = cos_arr.reshape((n_verts, 3))[v_idx]
    uvs[:, 0] = np.arctan2(pts[:, 1], pts[:, 0]) / math.tau + 0.5
    uvs[:, 1] = pts[:, 2] * 0.25
    mesh.uv_layers.active.data.foreach_set("uv", uvs.ravel())


def build_cypress():
    """
    v2 (29 Nov 2026, walk mode: "the lower part does not seem connected to the base"): every part (trunk, boughs,
    buttress roots, knees) used to be a separate open tube pushed into the trunk, so the buttresses read as slabs leaning
    on it with hard seams. Now each part is its own closed tube, the set is fused into one watertight surface (voxel
    remesh), and only the junctions (where a vertex lies near two different parts) are smoothed into fillets, so the
    buttresses flare out of the trunk and the boughs grow out of it. Splines and radii are unchanged (physics).
    """
    clear_scene()
    parts = []          # (group, bmesh)

    def new_part(group):
        b = bmesh.new()
        parts.append((group, b))
        return b

    # 1. Massive fluted ancient cypress trunk (identical spline -> identical physics!)
    trunk_ctrl = [
        Vector((0.0, 0.0, -1.8)),
        Vector((0.05, 0.04, 0.6)),
        Vector((0.18, -0.05, 2.8)),
        Vector((-0.08, -0.15, 5.6)),
        Vector((-0.38, -0.10, 9.2)),
        Vector((-0.55, 0.08, 13.8)),
    ]
    trunk_pts = catmull_rom(trunk_ctrl, 9)
    trunk_rad = []
    for i in range(len(trunk_pts)):
        u = i / (len(trunk_pts) - 1)
        flare = 1.15 * ((1.0 - min(1.0, u * 3.1)) ** 2.1)
        r = 0.96 * (1.0 - 0.48 * u) + flare
        trunk_rad.append(r)
    add_organic_tube(new_part("trunk"), trunk_pts, trunk_rad, ring_n=32, flute_amp=0.15, flute_freq=7, bark_amp=0.062, cap_end=True, twist=0.48, cap_start=True)

    # 2. Hero climbable overhanging river bough (higher res + gnarlier split bark ridges for B1 & C1 macro!)
    bough_ctrl = [
        Vector((0.35, -0.08, 2.35)),
        Vector((2.15, -0.35, 2.78)),
        Vector((4.65, -0.68, 3.22)),
        Vector((7.20, -1.05, 3.68)),
        Vector((9.35, -1.45, 4.45)),
        Vector((10.95, -1.75, 5.65)),
    ]
    bough_pts_path = catmull_rom(bough_ctrl, 10)
    bough_rad_path = [0.62 * (1.0 - 0.72 * (i / (len(bough_pts_path) - 1)) ** 0.85) for i in range(len(bough_pts_path))]

    # Render mesh uses denser 16-subdivision spine + 32 radial segments for razor-crisp close-up bark relief!
    bough_pts_hi = catmull_rom(bough_ctrl, 16)
    bough_rad_hi = [0.62 * (1.0 - 0.72 * (i / (len(bough_pts_hi) - 1)) ** 0.85) for i in range(len(bough_pts_hi))]
    add_organic_tube(new_part("bough"), bough_pts_hi, bough_rad_hi, ring_n=32, flute_amp=0.09, flute_freq=6, bark_amp=0.056, cap_end=True, twist=0.75, ridge_freq=18.0, cap_start=True)

    # Sub-branch forking off the hero bough
    fork_ctrl = [
        Vector((6.4, -0.92, 3.55)),
        Vector((7.8, -0.25, 4.45)),
        Vector((9.4, 0.45, 5.55)),
    ]
    fork_pts = catmull_rom(fork_ctrl, 8)
    fork_rad = [0.24 * (1.0 - 0.72 * (i / (len(fork_pts) - 1))) for i in range(len(fork_pts))]
    add_organic_tube(new_part("fork"), fork_pts, fork_rad, ring_n=14, flute_amp=0.05, flute_freq=4, bark_amp=0.030, cap_end=True, cap_start=True)

    # 3. Secondary upper canopy boughs
    canopy_defs = [
        ([Vector((-0.1, -0.1, 4.6)), Vector((-2.4, -1.5, 6.2)), Vector((-4.8, -2.9, 8.1))], 0.42),
        ([Vector((0.0, 0.05, 6.4)), Vector((2.6, 1.8, 8.2)), Vector((5.4, 3.4, 10.1))], 0.38),
        ([Vector((-0.3, -0.1, 8.2)), Vector((-3.1, 1.6, 10.4)), Vector((-5.8, 3.2, 12.2))], 0.34),
        ([Vector((-0.2, -0.1, 7.2)), Vector((1.6, -2.8, 9.4)), Vector((3.2, -5.2, 11.4))], 0.30),
    ]
    for ci, (ctrl, r_start) in enumerate(canopy_defs):
        pts = catmull_rom(ctrl, 6)
        rads = [r_start * (1.0 - 0.76 * (i / (len(pts) - 1))) for i in range(len(pts))]
        add_organic_tube(new_part(f"limb{ci}"), pts, rads, ring_n=16, flute_amp=0.06, flute_freq=4, bark_amp=0.032, cap_end=True, cap_start=True)

    # 4. Seven gnarled buttress roots plunging down the bank & into the river edge
    root_angles = [-0.25, 0.35, 0.98, 1.72, 2.55, 3.45, 4.65]
    for idx, ang in enumerate(root_angles):
        reach = 3.5 + (idx % 3) * 0.95
        ca, sa = math.cos(ang), math.sin(ang)
        wiggle = (1 if idx % 2 == 0 else -1) * 0.48
        # the roots run out over the ground (half-buried toward the tip) instead of diving into it: on the uphill side
        # the old fixed heights sliced them off at the slope as flat-topped stumps
        x1, y1 = ca * (reach * 0.42) - sa * wiggle * 0.3, sa * (reach * 0.42) + ca * wiggle * 0.3
        x2, y2 = ca * (reach * 0.78) + sa * wiggle * 0.5, sa * (reach * 0.78) - ca * wiggle * 0.5
        x3, y3 = ca * reach, sa * reach
        ctrl = [
            # start inside the trunk (it used to start just outside it at 2.2 m, a capped sleeve standing proud)
            Vector((ca * 0.25, sa * 0.25, 2.45 + (idx % 2) * 0.3)),
            Vector((ca * 0.95, sa * 0.95, 1.35 + (idx % 2) * 0.2)),
            Vector((x1, y1, max(0.55, ground_local(x1, y1) + 0.38))),
            Vector((x2, y2, max(-0.18, ground_local(x2, y2) + 0.10) if ground_local(x2, y2) > -0.3 else -0.18)),
            Vector((x3, y3, ground_local(x3, y3) - 0.28 if ground_local(x3, y3) > -0.6 else -1.05)),
        ]
        pts = catmull_rom(ctrl, 8)
        rads = [0.46 * (1.0 - 0.74 * (i / (len(pts) - 1)) ** 0.8) for i in range(len(pts))]
        add_organic_tube(new_part(f"root{idx}"), pts, rads, ring_n=20, flute_amp=0.16, flute_freq=4, bark_amp=0.042, cap_end=True, cap_start=True)

    # 5. Organic gnarled bald-cypress pneumatophore root-knee clusters (varied heights, humped elbows, fluted wet bases!)
    knees = [
        # (kx, ky, height, base_rad, lean_x, lean_y)
        (3.10, -0.92, 0.95, 0.24,  0.14, -0.08),
        (3.38, -1.22, 0.52, 0.16, -0.08,  0.10),
        (3.65, -1.55, 0.74, 0.18,  0.10, -0.12),
        (2.82,  0.72, 0.82, 0.21, -0.11,  0.07),
        (3.15,  1.05, 0.42, 0.15,  0.09,  0.09),
        (3.45,  1.38, 0.58, 0.16, -0.07, -0.09),
        (2.38, -2.18, 0.88, 0.20,  0.12, -0.06),
        (2.68, -2.42, 0.38, 0.14, -0.06,  0.08),
        (2.05, -0.18, 0.62, 0.19,  0.10,  0.05),
    ]
    for idx, (kx, ky, kh, kr, lx, ly) in enumerate(knees):
        pts = catmull_rom([
            Vector((kx - lx * 0.5, ky - ly * 0.5, -0.95)),
            Vector((kx + lx * 0.45, ky + ly * 0.35, kh * 0.22)),
            Vector((kx + lx * 0.85, ky + ly * 0.65, kh * 0.68)),
            Vector((kx + lx * 0.35, ky + ly * 0.90, kh)),
        ], 6)
        rads = []
        for i in range(len(pts)):
            u = i / (len(pts) - 1)
            # Flared fluted base -> bulbous organic cypress knee crown (not a sharp geometric traffic cone!)
            crown = math.sqrt(max(0.08, 1.0 - max(0.0, (u - 0.72) / 0.28) ** 2.2))
            flare = 0.38 * ((1.0 - u) ** 2.2)
            rads.append(kr * (0.72 + flare) * crown)
        add_organic_tube(new_part(f"knee{idx}"), pts, rads, ring_n=14, flute_amp=0.22, flute_freq=5, bark_amp=0.028, cap_end=True, twist=0.6, cap_start=True)

    # fuse: one object per part (kept as BVHs for the junction weights), joined, voxel-remeshed into one surface
    bvhs = []
    objs = []
    for gi, (group, b) in enumerate(parts):
        bmesh.ops.recalc_face_normals(b, faces=b.faces)
        bvhs.append(BVHTree.FromBMesh(b))
        m = bpy.data.meshes.new(f"part_{group}")
        b.to_mesh(m)
        b.free()
        o = bpy.data.objects.new(f"part_{group}", m)
        bpy.context.collection.objects.link(o)
        objs.append(o)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = "HeroCypress"
    rm = obj.modifiers.new("fuse", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = float(os.environ.get("CYP_VOXEL", "0.026"))
    rm.adaptivity = 0.0
    rm.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier="fuse")
    mesh = obj.data
    print(f"fused: {len(mesh.vertices)} verts")

    # junction weights: a vertex within ~0.5 m of two different parts sits in a seam -> smooth it into a fillet
    vg = obj.vertex_groups.new(name="junction")
    for v in mesh.vertices:
        ds = []
        for bv in bvhs:
            hit = bv.find_nearest(v.co, 0.7)
            ds.append(hit[3] if hit[0] is not None else 9.0)
        ds.sort()
        d2 = ds[1]
        w = max(0.0, min(1.0, (0.55 - d2) / 0.45))
        if w > 0.0:
            vg.add([v.index], w * w * (3 - 2 * w), "REPLACE")
    sm = obj.modifiers.new("fillet", "SMOOTH")
    sm.vertex_group = "junction"
    sm.factor = 0.75
    sm.iterations = int(os.environ.get("CYP_FILLET", "45"))
    bpy.ops.object.modifier_apply(modifier="fillet")
    dc = obj.modifiers.new("lod", "DECIMATE")
    dc.ratio = float(os.environ.get("CYP_DECIMATE", "0.11"))
    bpy.ops.object.modifier_apply(modifier="lod")
    obj.vertex_groups.clear()
    mesh = obj.data
    mesh.validate(clean_customdata=False)
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    print(f"decimated: {len(mesh.vertices)} verts, {len(mesh.polygons)} polys")
    mat = bpy.data.materials.new("CypressBark")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "COLOR_0"
        nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.78
    obj.data.materials.append(mat)

    bake_ao_and_moss(obj, moss_bias=0.10)

    out_glb = os.path.join(OUT_DIR, "cypress.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_attributes=True,
        export_yup=True,
    )

    def to_gltf(v):
        return [round(v.x, 3), round(v.z, 3), round(-v.y, 3)]

    path_data = {
        "trunk": [{"p": to_gltf(p), "r": round(r, 3)} for p, r in zip(trunk_pts[::2], trunk_rad[::2])],
        "bough": [{"p": to_gltf(p), "r": round(r, 3)} for p, r in zip(bough_pts_path[::2], bough_rad_path[::2])],
    }
    with open(os.path.join(OUT_DIR, "cypress_path.json"), "w") as f:
        json.dump(path_data, f, indent=2)
    print(f"Exported {out_glb}: {len(mesh.polygons)} polys, {len(mesh.vertices)} verts")


def build_fallen_log():
    clear_scene()
    bm_log = bmesh.new()
    ctrl = [
        Vector((-2.75, 0.16, 0.04)),
        Vector((-1.0, -0.06, 0.11)),
        Vector((0.85, 0.05, 0.08)),
        Vector((2.65, -0.14, -0.06)),
    ]
    pts = catmull_rom(ctrl, 10)
    rads = [0.35 * (1.0 - 0.36 * (i / (len(pts) - 1))) for i in range(len(pts))]
    rings = add_organic_tube(bm_log, pts, rads, ring_n=26, flute_amp=0.15, flute_freq=7, bark_amp=0.052, cap_end=False, twist=0.85)
    for end_idx, sign_dir in ((0, -1.0), (-1, 1.0)):
        ring = rings[end_idx]
        p_end = pts[end_idx]
        t_dir = (pts[1] - pts[0]).normalized() if end_idx == 0 else (pts[-1] - pts[-2]).normalized()
        for j, v in enumerate(ring):
            ang = (j / len(ring)) * math.tau
            splinter = (0.14 + 0.24 * (0.5 + 0.5 * math.sin(ang * 5.0 + end_idx * 2.1)) ** 1.8) * (0.6 + 0.4 * math.cos(ang * 3.0))
            v.co += t_dir * (sign_dir * splinter)
        c_hollow = bm_log.verts.new(p_end + t_dir * (-sign_dir * 0.12))
        for j in range(len(ring)):
            jn = (j + 1) % len(ring)
            try:
                if end_idx == 0:
                    bm_log.faces.new((ring[jn], ring[j], c_hollow))
                else:
                    bm_log.faces.new((ring[j], ring[jn], c_hollow))
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm_log, faces=bm_log.faces)
    m_log = bpy.data.meshes.new("FallenLogMesh")
    bm_log.to_mesh(m_log)
    bm_log.free()
    m_log.polygons.foreach_set("use_smooth", [True] * len(m_log.polygons))
    obj_log = bpy.data.objects.new("FallenLog", m_log)
    bpy.context.collection.objects.link(obj_log)
    mat_log = bpy.data.materials.new("CopperLog")
    mat_log.use_nodes = True
    nt_l = mat_log.node_tree
    if bsdf_l := nt_l.nodes.get("Principled BSDF"):
        vc_l = nt_l.nodes.new("ShaderNodeVertexColor")
        vc_l.layer_name = "COLOR_0"
        nt_l.links.new(vc_l.outputs["Color"], bsdf_l.inputs["Base Color"])
    obj_log.data.materials.append(mat_log)
    bake_ao_and_moss(obj_log, moss_bias=-0.06)

    bm_fun = bmesh.new()
    for k in range(72):
        col_centers = [0.22, 0.42, 0.62, 0.78]
        u_col = col_centers[k % len(col_centers)] + rng.uniform(-0.11, 0.11)
        idx = max(3, min(len(pts) - 4, int(u_col * (len(pts) - 1))))
        p = pts[idx]
        r = rads[idx]
        side = -1.0 if (k % 5 != 0) else 1.0
        elev = rng.uniform(-0.12, 0.62)
        out_dir = Vector((0.0, math.cos(elev) * side, math.sin(elev) + 0.12)).normalized()
        rad_f = rng.uniform(0.09, 0.25)
        thick = rad_f * 0.18
        center = p + out_dir * (r * 0.78) + Vector((rng.uniform(-0.08, 0.08), 0.0, rng.uniform(-0.04, 0.04)))
        segs = 10
        top_ring = []
        bot_ring = []
        for s in range(segs + 1):
            a = -math.pi * 0.54 + (s / segs) * math.pi * 1.08
            w = math.sin((s / segs) * math.pi)
            ruff = 1.0 + 0.14 * math.sin(s * 2.5 + k * 1.3)
            dx = math.sin(a) * rad_f * 1.25 * ruff
            dy = math.cos(a) * rad_f * ruff * side
            dz = (0.12 * (1.0 - w) + 0.035 * math.sin(s * 2.1 + k)) * rad_f
            top_ring.append(bm_fun.verts.new(center + Vector((dx, dy, dz + thick * 0.5))))
            bot_ring.append(bm_fun.verts.new(center + Vector((dx * 0.90, dy * 0.90, dz - thick * 0.5))))
        c_top = bm_fun.verts.new(center + Vector((0, 0, thick * 0.45)))
        c_bot = bm_fun.verts.new(center + Vector((0, 0, -thick * 0.45)))
        for s in range(segs):
            try:
                bm_fun.faces.new((c_top, top_ring[s], top_ring[s + 1]))
                bm_fun.faces.new((c_bot, bot_ring[s + 1], bot_ring[s]))
                bm_fun.faces.new((top_ring[s], bot_ring[s], bot_ring[s + 1], top_ring[s + 1]))
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm_fun, faces=bm_fun.faces)
    m_fun = bpy.data.meshes.new("ShelfFungiMesh")
    bm_fun.to_mesh(m_fun)
    bm_fun.free()
    m_fun.polygons.foreach_set("use_smooth", [True] * len(m_fun.polygons))
    obj_fun = bpy.data.objects.new("ShelfFungi", m_fun)
    bpy.context.collection.objects.link(obj_fun)
    mat_fun = bpy.data.materials.new("ShelfFungiMat")
    mat_fun.use_nodes = True
    nt_f = mat_fun.node_tree
    if bsdf_f := nt_f.nodes.get("Principled BSDF"):
        vc_f = nt_f.nodes.new("ShaderNodeVertexColor")
        vc_f.layer_name = "COLOR_0"
        nt_f.links.new(vc_f.outputs["Color"], bsdf_f.inputs["Base Color"])
    obj_fun.data.materials.append(mat_fun)
    bake_ao_and_moss(obj_fun, moss_bias=-0.4)

    out_glb = os.path.join(OUT_DIR, "fallen_log.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_attributes=True,
        export_yup=True,
    )
    print(f"Exported {out_glb}: log={len(m_log.polygons)} polys, fungi={len(m_fun.polygons)} polys")


if __name__ == "__main__":
    import sys
    only = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not only or "cypress" in only:
        build_cypress()
    if not only or "log" in only:
        build_fallen_log()
