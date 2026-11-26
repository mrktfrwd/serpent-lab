"""
SERPENT LAB — Hero Paleocene Buttressed Bald-Cypress (cypress.glb) & Fallen Fungi Log (fallen_log.glb)
Matches docs/art/frames/A1.jpg, B1.jpg, and F1.jpg:
  - Deeply fluted ancient cypress trunk with 7 buttressed roots & emergent river root knees
  - Thick, climbable overhanging bough spanning the river channel (+ exact spine exported to cypress_path.json)
  - Secondary upper canopy limbs + hanging bark knots + baked BVH vertex AO (RGB) & moss mask (A) in COLOR_0
  - Decaying weathered copper-brown fallen log crusted with shingled shelf fungi (F1.jpg)

Run: /Users/joeasare/.local/bin/blender -b -P tools/blender/cypress.py
"""
import json
import math
import os
import random
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix
from mathutils.noise import noise, multi_fractal
from mathutils.bvhtree import BVHTree

OUT_DIR = "/Users/joeasare/3d-pipeline/serpent-lab/public/models"
os.makedirs(OUT_DIR, exist_ok=True)
rng = random.Random(60000000)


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


def add_organic_tube(bm, spine, radii, ring_n=20, flute_amp=0.0, flute_freq=6, bark_amp=0.04, cap_end=True, twist=0.35):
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
            # Longitudinal buttress flutes (strongest near base) + spiral grain twist + coarse bark fissures
            flute = math.sin(ang * flute_freq + u * twist * 6.0) * flute_amp * ((1.0 - u) ** 1.4)
            flute2 = math.cos(ang * (flute_freq * 2 - 1) - u * 4.0) * flute_amp * 0.35 * ((1.0 - u) ** 1.2)
            # Multi-scale anisotropic bark fissures stretched along trunk axis
            q = p * 0.85 + rad_dir * 0.5
            furrow = math.sin(ang * 14.0 + noise(q * 1.4) * 4.5 + u * 8.0) * 0.5 + 0.5
            fissure = (furrow ** 1.6 - 0.38) * bark_amp
            knot = max(0.0, noise(p * 1.1 + Vector((3.1, 7.4, 1.9))) - 0.35) * bark_amp * 2.4
            r = max(0.03, r0 * (1.0 + flute + flute2) + fissure + knot)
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
    if cap_end and len(rings) > 0:
        c_tip = bm.verts.new(spine[-1] + (spine[-1] - spine[-2]).normalized() * radii[-1] * 0.4)
        last = rings[-1]
        for j in range(ring_n):
            jn = (j + 1) % ring_n
            try:
                bm.faces.new((last[j], last[jn], c_tip))
            except ValueError:
                pass
    return rings


def bake_ao_and_moss(obj, moss_bias=0.0):
    """Bake real Blender BVH hemisphere AO into COLOR_0 RGB and upward moss mask into COLOR_0 A."""
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    bvh = BVHTree.FromBMesh(bm)

    # Create UV & COLOR_0 cleanly before writing (never invalidate Python attribute refs!)
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    if "COLOR_0" in mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes["COLOR_0"])
    col_attr = mesh.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")

    # Golden-spiral hemisphere dirs (20 rays per vertex)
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
        # Note: in Blender Z is up (converted to +Y on glTF export!)
        n_up = max(0.0, n.z)
        m_noise = noise(p * 0.65 + Vector((1.7, -2.3, 4.1))) * 0.5 + 0.5
        moss = max(0.0, min(1.0, (n_up * 1.15 - 0.28 + m_noise * 0.42 + moss_bias) * (0.45 + 0.55 * ao)))
        v_moss[i] = moss

    bm.free()

    # Fill corner UVs (triplanar-friendly) and COLOR_0 via foreach_set
    n_loops = len(mesh.loops)
    v_idx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", v_idx)

    rgba = np.empty((n_loops, 4), dtype=np.float32)
    rgba[:, 0] = v_ao[v_idx]
    rgba[:, 1] = v_ao[v_idx]
    rgba[:, 2] = v_ao[v_idx]
    rgba[:, 3] = v_moss[v_idx]
    col_attr.data.foreach_set("color", rgba.ravel())

    # Simple cylindrical UVs as clean fallback
    uvs = np.empty((n_loops, 2), dtype=np.float32)
    cos_arr = np.empty(n_verts * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", cos_arr)
    pts = cos_arr.reshape((n_verts, 3))[v_idx]
    uvs[:, 0] = np.arctan2(pts[:, 1], pts[:, 0]) / math.tau + 0.5
    uvs[:, 1] = pts[:, 2] * 0.25
    mesh.uv_layers.active.data.foreach_set("uv", uvs.ravel())


def build_cypress():
    clear_scene()
    bm = bmesh.new()

    # Remember: Blender Z-up -> glTF exporter automatically converts (X, Y, Z) -> (X, Z, -Y)!
    # So to place the overhanging bough extending in glTF +X, +Y(up), +Z(forward toward camera):
    # Blender +X = glTF +X, Blender +Z = glTF +Y (up), Blender -Y = glTF +Z!
    # Tree base is at local origin (0, 0, 0), placed in world at (-5.6, 0.25, -1.8) in Three.js!

    # 1. Massive fluted ancient cypress trunk (z = -1.8 .. 14.8 m)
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
    add_organic_tube(bm, trunk_pts, trunk_rad, ring_n=28, flute_amp=0.26, flute_freq=7, bark_amp=0.055, cap_end=True, twist=0.45)

    # 2. Hero climbable overhanging river bough (sweeps from trunk +X over the flowing river channel!)
    # In glTF coords: starts at (0.55, 2.55, 0.15) -> reaches out to (+10.2, 4.35, 1.8)
    bough_ctrl = [
        Vector((0.35, -0.08, 2.35)),
        Vector((2.15, -0.35, 2.78)),
        Vector((4.65, -0.68, 3.22)),
        Vector((7.20, -1.05, 3.68)),
        Vector((9.35, -1.45, 4.45)),
        Vector((10.95, -1.75, 5.65)),
    ]
    bough_pts = catmull_rom(bough_ctrl, 10)
    bough_rad = [0.62 * (1.0 - 0.72 * (i / (len(bough_pts) - 1)) ** 0.85) for i in range(len(bough_pts))]
    add_organic_tube(bm, bough_pts, bough_rad, ring_n=22, flute_amp=0.08, flute_freq=5, bark_amp=0.042, cap_end=True, twist=0.7)

    # Sub-branch forking off the hero bough (frames B1/A1 silhouette cleanly)
    fork_ctrl = [
        Vector((6.4, -0.92, 3.55)),
        Vector((7.8, -0.25, 4.45)),
        Vector((9.4, 0.45, 5.55)),
    ]
    fork_pts = catmull_rom(fork_ctrl, 6)
    fork_rad = [0.24 * (1.0 - 0.72 * (i / (len(fork_pts) - 1))) for i in range(len(fork_pts))]
    add_organic_tube(bm, fork_pts, fork_rad, ring_n=12, flute_amp=0.04, flute_freq=4, bark_amp=0.024, cap_end=True)

    # 3. Secondary upper canopy boughs (framing misty sky in A1)
    canopy_defs = [
        ([Vector((-0.1, -0.1, 4.6)), Vector((-2.4, -1.5, 6.2)), Vector((-4.8, -2.9, 8.1))], 0.42),
        ([Vector((0.0, 0.05, 6.4)), Vector((2.6, 1.8, 8.2)), Vector((5.4, 3.4, 10.1))], 0.38),
        ([Vector((-0.3, -0.1, 8.2)), Vector((-3.1, 1.6, 10.4)), Vector((-5.8, 3.2, 12.2))], 0.34),
        ([Vector((-0.2, -0.1, 7.2)), Vector((1.6, -2.8, 9.4)), Vector((3.2, -5.2, 11.4))], 0.30),
    ]
    for ctrl, r_start in canopy_defs:
        pts = catmull_rom(ctrl, 6)
        rads = [r_start * (1.0 - 0.76 * (i / (len(pts) - 1))) for i in range(len(pts))]
        add_organic_tube(bm, pts, rads, ring_n=14, flute_amp=0.06, flute_freq=4, bark_amp=0.03, cap_end=True)

    # 4. Seven gnarled buttress roots plunging down the bank & into the river edge (A1!)
    root_angles = [-0.25, 0.35, 0.98, 1.72, 2.55, 3.45, 4.65]
    for idx, ang in enumerate(root_angles):
        reach = 3.4 + (idx % 3) * 0.95
        ca, sa = math.cos(ang), math.sin(ang)
        wiggle = (1 if idx % 2 == 0 else -1) * 0.45
        ctrl = [
            Vector((ca * 0.75, sa * 0.75, 2.15 + (idx % 2) * 0.35)),
            Vector((ca * (reach * 0.42) - sa * wiggle * 0.3, sa * (reach * 0.42) + ca * wiggle * 0.3, 0.75)),
            Vector((ca * (reach * 0.78) + sa * wiggle * 0.5, sa * (reach * 0.78) - ca * wiggle * 0.5, -0.18)),
            Vector((ca * reach, sa * reach, -1.05)),
        ]
        pts = catmull_rom(ctrl, 6)
        rads = [0.44 * (1.0 - 0.72 * (i / (len(pts) - 1))) for i in range(len(pts))]
        add_organic_tube(bm, pts, rads, ring_n=14, flute_amp=0.14, flute_freq=4, bark_amp=0.036, cap_end=True)

    # 5. Classic bald-cypress pneumatophore root knees poking up at the river edge (A1!)
    knees = [
        (3.15, -0.95, 1.35, 0.22),
        (3.65, -1.55, 0.92, 0.16),
        (2.85, 0.75, 1.05, 0.19),
        (3.45, 1.35, 0.72, 0.14),
        (2.35, -2.25, 1.15, 0.18),
    ]
    for kx, ky, kh, kr in knees:
        pts = catmull_rom([
            Vector((kx, ky, -0.95)),
            Vector((kx + 0.05, ky - 0.04, kh * 0.38)),
            Vector((kx - 0.02, ky + 0.02, kh)),
        ], 5)
        rads = [kr * (1.15 - 0.85 * (i / (len(pts) - 1)) ** 1.1) for i in range(len(pts))]
        add_organic_tube(bm, pts, rads, ring_n=12, flute_amp=0.10, flute_freq=4, bark_amp=0.02, cap_end=True)

    mesh = bpy.data.meshes.new("CypressMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

    obj = bpy.data.objects.new("HeroCypress", mesh)
    bpy.context.collection.objects.link(obj)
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

    bake_ao_and_moss(obj, moss_bias=0.08)

    out_glb = os.path.join(OUT_DIR, "cypress.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_attributes=True,
        export_yup=True,
    )

    # Export exact glTF-space (X, Z, -Y) climbable trunk & bough spine for Titanoboa physics!
    def to_gltf(v):
        return [round(v.x, 3), round(v.z, 3), round(-v.y, 3)]

    path_data = {
        "trunk": [{"p": to_gltf(p), "r": round(r, 3)} for p, r in zip(trunk_pts[::2], trunk_rad[::2])],
        "bough": [{"p": to_gltf(p), "r": round(r, 3)} for p, r in zip(bough_pts[::2], bough_rad[::2])],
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
    # Splintered decayed wood ends & deeper heartwood rot crevices (F1.jpg!)
    rings = add_organic_tube(bm_log, pts, rads, ring_n=24, flute_amp=0.14, flute_freq=7, bark_amp=0.048, cap_end=False, twist=0.85)
    # Jagged splintered wood shards at both broken log ends instead of clean flat caps!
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

    # Dense shingled clusters of 68 cream-rimmed shelf fungi brackets spilling along the damp log flank (F1.jpg!)
    bm_fun = bmesh.new()
    for k in range(68):
        # Cluster in 4 natural tiered colonies along the visible river-facing flank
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
    build_cypress()
    build_fallen_log()
