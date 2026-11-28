"""
SERPENT LAB — Milestone 5 Hyper-Realism Juvenile Paleocene Dyrosaurid Crocodile (public/models/dyrosaurid.glb)
Upgrades over M4 (matching docs/art/frames/E1.jpg):
  - Fixed circumferential UV wrap seam in build_loft_part (n_rad + 1 duplicated seam column -> zero dorsal seam smear!)
  - Proper outward-oriented UVs & COLOR_0 on CrocEyeLeft/CrocEyeRight for real vertical-slit reptilian eye shader
  - Crisper 4-row armored keeled osteoderms, muscular shoulder/pelvis silhouette, and wider splayed mud-bracing legs
    clearly visible outside the constricting coils (E1.jpg!)
  - Relative derived output paths

Run: /Users/joeasare/.local/bin/blender -b -P tools/blender/dyrosaurid.py
"""
import math
import os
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


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def gltf_v(x, y, z):
    return Vector((x, -z, y))


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def ensure_outward_normals(bm, ref_center):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    dot_sum = sum(f.normal.dot(f.calc_center_median() - ref_center) for f in bm.faces)
    if dot_sum < 0.0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.normal_update()


def make_mat(name, base_rgba=(0.24, 0.26, 0.20, 1.0), rough=0.52, use_vc=True):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        if use_vc:
            vc = nt.nodes.new("ShaderNodeVertexColor")
            vc.layer_name = "COLOR_0"
            nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
        else:
            bsdf.inputs["Base Color"].default_value = base_rgba
        bsdf.inputs["Roughness"].default_value = rough
    return mat


def bake_croc_ao(obj, ventral_fn):
    mesh = obj.data
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bvh = BVHTree.FromBMesh(bm)

    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    if "COLOR_0" in mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes["COLOR_0"])
    col_attr = mesh.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")

    dirs = []
    n_rays = 24
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for k in range(n_rays):
        y = (k + 0.5) / n_rays
        rr = math.sqrt(max(0.0, 1.0 - y * y))
        th = golden * k
        dirs.append(Vector((math.cos(th) * rr, math.sin(th) * rr, y)))

    n_verts = len(mesh.vertices)
    v_ao = np.ones(n_verts, dtype=np.float32)
    v_vent = np.zeros(n_verts, dtype=np.float32)
    for i, v in enumerate(mesh.vertices):
        p = v.co
        n = v.normal.normalized()
        up = Vector((0, 0, 1)) if abs(n.z) < 0.92 else Vector((1, 0, 0))
        t1 = n.cross(up).normalized()
        t2 = n.cross(t1).normalized()
        occ = 0.0
        for d in dirs:
            wdir = t1 * d.x + t2 * d.y + n * d.z
            hit = bvh.ray_cast(p + n * 0.003, wdir, 0.25)
            if hit[0] is not None:
                occ += 1.0 - min(1.0, hit[3] / 0.25) * 0.72
        v_ao[i] = max(0.22, min(1.0, 1.0 - (occ / n_rays) * 0.85))
        v_vent[i] = max(0.0, min(1.0, ventral_fn(p.x, p.z, -p.y)))
    bm.free()

    n_loops = len(mesh.loops)
    v_idx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", v_idx)
    rgba = np.empty((n_loops, 4), dtype=np.float32)
    rgba[:, 0] = v_ao[v_idx]
    rgba[:, 1] = v_vent[v_idx]
    rgba[:, 2] = 0.5
    rgba[:, 3] = 1.0
    col_attr.data.foreach_set("color", rgba.ravel())


def build_loft_part(name, n_len, n_rad, profile_fn, uv_scale_u=1.0, uv_off_u=0.0):
    """Lofted crocodilian body/snout/tail with seam-duplicated UVs (zero dorsal wrap smear!)."""
    bm = bmesh.new()
    rings = []
    meta = []
    for iz in range(n_len):
        u = iz / (n_len - 1)
        ring = []
        for ir in range(n_rad + 1):
            v = ir / n_rad
            ang = 0.0 if ir == n_rad else v * math.tau
            x, y, z = profile_fn(u, ang)
            ring.append(bm.verts.new(gltf_v(x, y, z)))
            meta.append((u, v, x, y, z))
        rings.append(ring)

    for iz in range(n_len - 1):
        rA, rB = rings[iz], rings[iz + 1]
        for ir in range(n_rad):
            bm.faces.new((rA[ir], rB[ir], rB[ir + 1], rA[ir + 1]))

    x0, y0, z0 = profile_fn(0.0, 0.0)
    x1, y1, z1 = profile_fn(1.0, 0.0)
    c0 = bm.verts.new(gltf_v(0.0, y0 * 0.25, z0 - 0.015))
    c1 = bm.verts.new(gltf_v(0.0, y1 * 0.25, z1 + 0.015))
    meta.append((0.0, 0.5, 0.0, y0 * 0.25, z0 - 0.015))
    meta.append((1.0, 0.5, 0.0, y1 * 0.25, z1 + 0.015))
    for ir in range(n_rad):
        bm.faces.new((rings[0][ir + 1], c0, rings[0][ir]))
        bm.faces.new((rings[-1][ir], c1, rings[-1][ir + 1]))

    cx = sum(m[2] for m in meta) / len(meta)
    cy = sum(m[3] for m in meta) / len(meta)
    cz = sum(m[4] for m in meta) / len(meta)
    ensure_outward_normals(bm, gltf_v(cx, cy, cz))

    mesh = bpy.data.meshes.new(f"{name}Mesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

    mesh.uv_layers.new(name="UVMap")
    n_loops = len(mesh.loops)
    v_idx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", v_idx)
    uvs = np.empty((n_loops, 2), dtype=np.float32)
    for li, vi in enumerate(v_idx):
        uvs[li, 0] = uv_off_u + meta[vi][0] * uv_scale_u
        uvs[li, 1] = meta[vi][1]
    mesh.uv_layers.active.data.foreach_set("uv", uvs.ravel())
    return mesh, meta


def build_torso(croc_mat):
    def prof(u, ang):
        # Sleek E1-accurate Paleocene dyrosaurid torso (z = -1.14 .. +0.96 -> clean 1.84 m thoracic span between legs!)
        z = -1.14 + u * 2.10
        mid = math.sin(u * math.pi)
        half_w = 0.172 + mid * 0.092
        top_h = 0.138 + mid * 0.056
        bot_h = 0.112 + mid * 0.030

        sa, ca = math.sin(ang), math.cos(ang)
        x = math.copysign(abs(sa) ** 0.85, sa) * half_w
        y = (ca ** 0.82) * top_h if ca >= 0 else -(abs(ca) ** 0.70) * bot_h

        if ca > 0.30:
            scute_ring = 0.5 + 0.5 * math.sin(z * 38.0)
            row1 = math.exp(-((abs(sa) - 0.18) / 0.085) ** 2)
            row2 = math.exp(-((abs(sa) - 0.45) / 0.095) ** 2)
            keel = (row1 * 1.0 + row2 * 0.78) * (0.30 + 0.70 * (scute_ring ** 1.8)) * smoothstep(0.30, 0.72, ca)
            y += keel * 0.028
        return x, y, z

    mesh, meta = build_loft_part("CrocTorso", 56, 40, prof, uv_scale_u=1.9, uv_off_u=0.0)
    obj = bpy.data.objects.new("CrocTorso", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(croc_mat)
    bake_croc_ao(obj, lambda x, y, z: smoothstep(-0.02, -0.095, y))

    obj.shape_key_add(name="Basis", from_mix=False)
    sk = obj.shape_key_add(name="RibCompress", from_mix=False)
    for vi, (_, _, x, y, z) in enumerate(meta):
        mid_k = math.exp(-(((z + 0.08) / 0.62) ** 2))
        sk.data[vi].co = gltf_v(x * (1.0 - 0.16 * mid_k), y * (1.0 - 0.12 * mid_k), z)
    return obj


def build_head_and_jaw(parent_torso, croc_mat, teeth_mat, eye_mat):
    def head_prof(u, ang):
        z = -0.06 + u * 0.78
        cranium = math.exp(-((z - 0.11) / 0.145) ** 2)
        tip_r = math.sqrt(max(0.03, 1.0 - smoothstep(0.64, 0.72, z) ** 2.2))
        rosette = math.exp(-((z - 0.65) / 0.055) ** 2) * 0.018
        half_w = (0.064 + cranium * 0.102 + rosette) * tip_r
        top_h = (0.045 + cranium * 0.068 + math.exp(-((z - 0.66) / 0.04) ** 2) * 0.014) * tip_r
        jaw_split = smoothstep(0.06, 0.14, z)
        bot_h = (0.088 * (1.0 - jaw_split) + 0.018 * jaw_split) * tip_r

        sa, ca = math.sin(ang), math.cos(ang)
        x = math.copysign(abs(sa) ** 0.88, sa) * half_w
        y = (ca ** 0.85) * top_h if ca >= 0 else -(abs(ca) ** 0.78) * bot_h
        brow = math.exp(-((z - 0.20) / 0.052) ** 2) * math.exp(-((abs(sa) - 0.56) / 0.23) ** 2) * smoothstep(0.20, 0.80, ca)
        y += brow * 0.036
        x += math.copysign(brow * 0.012, sa)
        boss = noise(Vector((x * 28.0, z * 22.0, y * 28.0))) * 0.006 * max(0.0, ca)
        y += boss
        return x, y, z

    m_head, _ = build_loft_part("CrocHead", 40, 32, head_prof, uv_scale_u=0.80, uv_off_u=1.9)
    obj_head = bpy.data.objects.new("CrocHead", m_head)
    obj_head.location = gltf_v(0.0, 0.03, 0.90)
    obj_head.scale = (1.06, 1.06, 1.08)
    obj_head.parent = parent_torso
    bpy.context.collection.objects.link(obj_head)
    obj_head.data.materials.append(croc_mat)
    bake_croc_ao(obj_head, lambda x, y, z: smoothstep(-0.01, -0.05, y))

    def jaw_prof(u, ang):
        zr = -0.04 + u * 0.66
        cr = math.exp(-((zr - 0.02) / 0.12) ** 2)
        tip_r = math.sqrt(max(0.03, 1.0 - smoothstep(0.55, 0.62, zr) ** 2.2))
        half_w = (0.054 + cr * 0.090) * tip_r
        top_h = 0.016 * tip_r
        bot_h = (0.042 + cr * 0.032) * tip_r
        sa, ca = math.sin(ang), math.cos(ang)
        x = math.copysign(abs(sa) ** 0.88, sa) * half_w
        y = (ca ** 0.8) * top_h if ca >= 0 else -(abs(ca) ** 0.78) * bot_h
        return x, y, zr

    m_jaw, _ = build_loft_part("CrocLowerJaw", 28, 24, jaw_prof, uv_scale_u=0.65, uv_off_u=2.1)
    obj_jaw = bpy.data.objects.new("CrocLowerJaw", m_jaw)
    obj_jaw.location = gltf_v(0.0, -0.024, 0.07)
    obj_jaw.parent = obj_head
    bpy.context.collection.objects.link(obj_jaw)
    obj_jaw.data.materials.append(croc_mat)
    bake_croc_ao(obj_jaw, lambda x, y, z: smoothstep(0.005, -0.022, y))

    def make_teeth_row(name, parent, z_start, z_end, w_start, w_end, y_base, dir_y, count):
        bm = bmesh.new()
        for side in (-1.0, 1.0):
            for k in range(count):
                t = k / max(1, count - 1)
                z = z_start + t * (z_end - z_start)
                x = side * (w_start + (w_end - w_start) * (t ** 0.65))
                flen = (0.021 + 0.012 * ((k % 3) == 1)) * (1.0 - 0.2 * t)
                rad = 0.0046
                ring = []
                for j in range(6):
                    a = (j / 6.0) * math.tau
                    ring.append(bm.verts.new(gltf_v(x + math.cos(a) * rad, y_base, z + math.sin(a) * rad)))
                tip = bm.verts.new(gltf_v(x + side * 0.003, y_base + dir_y * flen, z))
                for j in range(6):
                    jn = (j + 1) % 6
                    if dir_y < 0:
                        bm.faces.new((ring[j], ring[jn], tip))
                    else:
                        bm.faces.new((ring[jn], ring[j], tip))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        m = bpy.data.meshes.new(f"{name}Mesh")
        bm.to_mesh(m)
        bm.free()
        m.polygons.foreach_set("use_smooth", [True] * len(m.polygons))
        o = bpy.data.objects.new(name, m)
        o.parent = parent
        bpy.context.collection.objects.link(o)
        o.data.materials.append(teeth_mat)

    make_teeth_row("CrocUpperTeeth", obj_head, 0.22, 0.66, 0.090, 0.048, -0.012, -1.0, 15)
    make_teeth_row("CrocLowerTeeth", obj_jaw, 0.14, 0.56, 0.080, 0.042, 0.008, 1.0, 14)

    # Proper UV-mapped reptilian eye globes (left & right separate so each iris faces cleanly outward!)
    for suffix, sx in (("Left", 1.0), ("Right", -1.0)):
        bm_e = bmesh.new()
        bmesh.ops.create_uvsphere(bm_e, u_segments=20, v_segments=14, radius=0.0235)
        m_e = bpy.data.meshes.new(f"CrocEye{suffix}Mesh")
        bm_e.to_mesh(m_e)
        bm_e.free()
        m_e.polygons.foreach_set("use_smooth", [True] * len(m_e.polygons))

        m_e.uv_layers.new(name="UVMap")
        col_attr = m_e.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")
        n_loops = len(m_e.loops)
        v_idx = np.empty(n_loops, dtype=np.int32)
        m_e.loops.foreach_get("vertex_index", v_idx)
        cos = np.empty(len(m_e.vertices) * 3, dtype=np.float32)
        m_e.vertices.foreach_get("co", cos)
        pts = cos.reshape((-1, 3))[v_idx]

        uvs = np.empty((n_loops, 2), dtype=np.float32)
        u_fwd = -pts[:, 1] * sx
        v_up = pts[:, 2]
        out_k = pts[:, 0] * sx
        uvs[:, 0] = 0.5 + (u_fwd / 0.0235) * 0.48
        uvs[:, 1] = 0.5 + (v_up / 0.0235) * 0.48
        m_e.uv_layers.active.data.foreach_set("uv", uvs.ravel())

        rgba = np.ones((n_loops, 4), dtype=np.float32)
        rgba[:, 0] = np.clip((out_k / 0.0235) * 0.5 + 0.5, 0.0, 1.0)
        rgba[:, 1] = rgba[:, 0]
        rgba[:, 2] = rgba[:, 0]
        col_attr.data.foreach_set("color", rgba.ravel())
        m_e.validate()

        o_e = bpy.data.objects.new(f"CrocEye{suffix}", m_e)
        o_e.location = gltf_v(sx * 0.072, 0.084, 0.202)
        o_e.parent = obj_head
        bpy.context.collection.objects.link(o_e)
        o_e.data.materials.append(eye_mat)

    return obj_head, obj_jaw


def build_tail(parent_torso, croc_mat):
    def tail_prof(u, ang):
        zr = 0.04 - u * 1.66
        taper = (1.0 - u * 0.86) ** 0.92
        half_w = 0.156 * taper * (1.0 - 0.28 * smoothstep(0.3, 1.0, u))
        top_h = 0.138 * taper
        bot_h = 0.106 * taper

        sa, ca = math.sin(ang), math.cos(ang)
        x = math.copysign(abs(sa) ** 0.86, sa) * half_w
        y = (ca ** 0.85) * top_h if ca >= 0 else -(abs(ca) ** 0.78) * bot_h

        if ca > 0.34:
            saw = (0.5 + 0.5 * math.sin(-zr * 38.0)) ** 1.8
            double_k = 1.0 - smoothstep(0.35, 0.65, u)
            single_k = smoothstep(0.35, 0.65, u)
            dbl = math.exp(-((abs(sa) - 0.24) / 0.10) ** 2) * double_k
            sgl = math.exp(-((abs(sa) / 0.12) ** 2)) * single_k
            crest = (dbl + sgl * 1.30) * (0.25 + 0.75 * saw) * smoothstep(0.34, 0.82, ca) * (1.0 - u * 0.42)
            y += crest * 0.064
        return x, y, zr

    mesh, meta = build_loft_part("CrocTail", 48, 30, tail_prof, uv_scale_u=1.65, uv_off_u=2.75)
    obj = bpy.data.objects.new("CrocTail", mesh)
    obj.location = gltf_v(0.0, 0.01, -1.08)
    obj.parent = parent_torso
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(croc_mat)
    bake_croc_ao(obj, lambda x, y, z: smoothstep(-0.02, -0.08, y))

    obj.shape_key_add(name="Basis", from_mix=False)
    sk_l = obj.shape_key_add(name="TailWhipL", from_mix=False)
    sk_r = obj.shape_key_add(name="TailWhipR", from_mix=False)
    for vi, (u, _, x, y, zr) in enumerate(meta):
        bend = (u ** 1.6) * 0.50
        sk_l.data[vi].co = gltf_v(x + bend, y + abs(bend) * 0.12, zr + (u ** 1.8) * 0.08)
        sk_r.data[vi].co = gltf_v(x - bend, y + abs(bend) * 0.12, zr + (u ** 1.8) * 0.08)
    return obj


def build_limbs(parent_torso, croc_mat):
    """4 muscular sprawling legs positioned cleanly fore (+0.82) & aft (-1.02) of the thoracic constriction coils (E1.jpg!)."""
    defs = [
        ("LegFL",  1.0,  0.19, -0.02,  0.82, 1.06),
        ("LegFR", -1.0, -0.19, -0.02,  0.82, 1.06),
        ("LegBL",  1.0,  0.18, -0.02, -1.02, 1.18),
        ("LegBR", -1.0, -0.18, -0.02, -1.02, 1.18),
    ]
    for name, sx, px, py, pz, sc in defs:
        bm = bmesh.new()
        is_front = pz > 0
        pts = [
            Vector((0.0, 0.02, 0.0)),
            Vector((sx * 0.17 * sc, 0.01, (0.08 if is_front else -0.10) * sc)),
            Vector((sx * 0.25 * sc, -0.075 * sc, (0.16 if is_front else -0.04) * sc)),
            Vector((sx * 0.28 * sc, -0.135 * sc, (0.26 if is_front else 0.06) * sc)),
        ]
        rads = [0.074 * sc, 0.058 * sc, 0.045 * sc, 0.038 * sc]

        rings = []
        n_rad = 14
        for i in range(len(pts)):
            p = pts[i]
            t = (pts[min(len(pts) - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
            up = Vector((0, 1, 0)) if abs(t.y) < 0.9 else Vector((0, 0, 1))
            s1 = t.cross(up).normalized()
            s2 = s1.cross(t).normalized()
            r = rads[i]
            ring = []
            for j in range(n_rad):
                a = (j / n_rad) * math.tau
                q = p + (s1 * math.cos(a) + s2 * math.sin(a)) * r
                ring.append(bm.verts.new(gltf_v(q.x, q.y, q.z)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            for j in range(n_rad):
                jn = (j + 1) % n_rad
                bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][jn], rings[i][jn]))
        f_end = pts[-1]
        c_foot = bm.verts.new(gltf_v(f_end.x, f_end.y, f_end.z + 0.02))
        for j in range(n_rad):
            jn = (j + 1) % n_rad
            bm.faces.new((rings[-1][j], c_foot, rings[-1][jn]))

        for t_idx in range(4):
            ang = (-0.58 + (t_idx / 3.0) * 1.18) * sx
            t_dir = Vector((math.sin(ang) * 0.72 + sx * 0.34, -0.15, math.cos(ang))).normalized()
            t_len = 0.105 * sc
            t_base = f_end + Vector((0, -0.008, 0))
            t_mid = t_base + t_dir * (t_len * 0.65)
            t_tip = t_base + t_dir * t_len + Vector((0, -0.016, 0))
            tr0, tr1 = [], []
            for j in range(6):
                a = (j / 6.0) * math.tau
                off = Vector((math.cos(a), math.sin(a) * 0.7, 0)) * 0.015
                tr0.append(bm.verts.new(gltf_v(t_base.x + off.x, t_base.y + off.y, t_base.z)))
                tr1.append(bm.verts.new(gltf_v(t_mid.x + off.x * 0.65, t_mid.y + off.y * 0.65, t_mid.z)))
            v_tip = bm.verts.new(gltf_v(t_tip.x, t_tip.y, t_tip.z))
            for j in range(6):
                jn = (j + 1) % 6
                bm.faces.new((tr0[j], tr1[j], tr1[jn], tr0[jn]))
                bm.faces.new((tr1[j], v_tip, tr1[jn]))

        ensure_outward_normals(bm, gltf_v(sx * 0.14, -0.05, 0.08))
        mesh = bpy.data.meshes.new(f"{name}Mesh")
        bm.to_mesh(mesh)
        bm.free()
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        obj = bpy.data.objects.new(name, mesh)
        obj.location = gltf_v(px, py, pz)
        obj.parent = parent_torso
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(croc_mat)
        bake_croc_ao(obj, lambda x, y, z: smoothstep(-0.04, -0.11, y))


def main():
    clear_scene()
    croc_mat = make_mat("DyrosauridHide", (0.26, 0.27, 0.21, 1.0), rough=0.46, use_vc=True)
    teeth_mat = make_mat("CrocTeeth", (0.86, 0.82, 0.70, 1.0), rough=0.20, use_vc=False)
    eye_mat = make_mat("CrocEye", (0.62, 0.56, 0.22, 1.0), rough=0.05, use_vc=True)

    torso = build_torso(croc_mat)
    build_head_and_jaw(torso, croc_mat, teeth_mat, eye_mat)
    build_tail(torso, croc_mat)
    build_limbs(torso, croc_mat)

    out_glb = os.path.join(OUT_DIR, "dyrosaurid.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_attributes=True,
        export_morph=True,
        export_yup=True,
    )
    total_polys = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"Exported {out_glb}: {total_polys} total polys across {[o.name for o in bpy.data.objects if o.type == 'MESH']}")


if __name__ == "__main__":
    main()
