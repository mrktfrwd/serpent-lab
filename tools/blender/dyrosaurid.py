"""
SERPENT LAB — Blender Sculpted Juvenile Paleocene Dyrosaurid Crocodile (public/models/dyrosaurid.glb)
Matches docs/art/frames/E1.jpg:
  - ~2.75 m Paleocene river dyrosaurid (long narrow snout, heavy armored osteoderm dorsal scutes,
    flattened mud-hugging belly, double->single serrated swimming tail crest, 4 sprawling clawed limbs).
  - Articulated hierarchy for live reactive struggle & constriction animation:
      CrocTorso (origin 0,0,0, Shape Key: RibCompress)
        ├── CrocHead (pivoted at neck z=+0.54)
        │     ├── CrocLowerJaw (hinged jaw gape) + CrocLowerTeeth
        │     ├── CrocUpperTeeth
        │     └── CrocEyes
        ├── CrocTail (pivoted at hip z=-0.52, Shape Keys: TailWhipL, TailWhipR)
        └── LegFL, LegFR, LegBL, LegBR (4 articulated sprawling clawed legs)
  - Outward-verified normals + baked BVH hemisphere AO (COLOR_0.R) + ventral/scute mask (COLOR_0.G).

Coordinate convention: glTF (+X left, +Y up, +Z forward) via gltf_v(x, y, z) = (x, -z, y).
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

OUT_DIR = "/Users/joeasare/3d-pipeline/serpent-lab/public/models"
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
    """Bake BVH hemisphere AO into COLOR_0.R and pale ventral/osteoderm highlight mask into COLOR_0.G."""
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
    n_rays = 20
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
        v_ao[i] = max(0.24, min(1.0, 1.0 - (occ / n_rays) * 0.82))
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
    """Generic lofted crocodilian body/snout/tail builder with clean UVMap & outward normals."""
    bm = bmesh.new()
    rings = []
    meta = []
    for iz in range(n_len):
        u = iz / (n_len - 1)
        ring = []
        for ir in range(n_rad):
            v = ir / n_rad
            ang = v * math.tau
            x, y, z = profile_fn(u, ang)
            ring.append(bm.verts.new(gltf_v(x, y, z)))
            meta.append((u, v, x, y, z))
        rings.append(ring)

    for iz in range(n_len - 1):
        rA, rB = rings[iz], rings[iz + 1]
        for ir in range(n_rad):
            irn = (ir + 1) % n_rad
            bm.faces.new((rA[ir], rB[ir], rB[irn], rA[irn]))

    # Cap start & end cleanly
    x0, y0, z0 = profile_fn(0.0, 0.0)
    x1, y1, z1 = profile_fn(1.0, 0.0)
    c0 = bm.verts.new(gltf_v(0.0, y0 * 0.25, z0 - 0.015))
    c1 = bm.verts.new(gltf_v(0.0, y1 * 0.25, z1 + 0.015))
    meta.append((0.0, 0.0, 0.0, y0 * 0.25, z0 - 0.015))
    meta.append((1.0, 0.0, 0.0, y1 * 0.25, z1 + 0.015))
    for ir in range(n_rad):
        irn = (ir + 1) % n_rad
        bm.faces.new((rings[0][irn], c0, rings[0][ir]))
        bm.faces.new((rings[-1][ir], c1, rings[-1][irn]))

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
    """Armored crocodilian thorax/abdomen (z = -0.58 .. +0.60) with 4 keeled osteoderm rows & RibCompress shape key."""
    def prof(u, ang):
        z = -0.58 + u * 1.18
        # Barrel-chested torso tapering softly into muscular neck (+Z) and pelvis (-Z)
        mid = math.sin(u * math.pi)
        half_w = 0.165 + mid * 0.088
        top_h = 0.135 + mid * 0.052
        bot_h = 0.115 + mid * 0.032

        sa, ca = math.sin(ang), math.cos(ang)
        x = math.copysign(abs(sa) ** 0.85, sa) * half_w
        y = (ca ** 0.82) * top_h if ca >= 0 else -(abs(ca) ** 0.72) * bot_h

        # 4 longitudinal armored dorsal osteoderm scute rows (signature crocodilian armor in E1.jpg!)
        if ca > 0.32:
            scute_ring = 0.5 + 0.5 * math.sin(z * 36.0)
            row1 = math.exp(-((abs(sa) - 0.19) / 0.09) ** 2)
            row2 = math.exp(-((abs(sa) - 0.46) / 0.10) ** 2)
            keel = (row1 * 1.0 + row2 * 0.75) * (0.35 + 0.65 * (scute_ring ** 1.6)) * smoothstep(0.32, 0.75, ca)
            y += keel * 0.024
        return x, y, z

    mesh, meta = build_loft_part("CrocTorso", 38, 36, prof, uv_scale_u=1.2, uv_off_u=0.0)
    obj = bpy.data.objects.new("CrocTorso", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(croc_mat)
    bake_croc_ao(obj, lambda x, y, z: smoothstep(-0.02, -0.10, y))

    # Shape key: RibCompress (visibly compresses armored ribcage inward when Titanoboa coils tighten!)
    obj.shape_key_add(name="Basis", from_mix=False)
    sk = obj.shape_key_add(name="RibCompress", from_mix=False)
    for vi, (_, _, x, y, z) in enumerate(meta):
        mid_k = math.exp(-((z / 0.36) ** 2))
        sk.data[vi].co = gltf_v(x * (1.0 - 0.16 * mid_k), y * (1.0 - 0.12 * mid_k), z)
    return obj


def build_head_and_jaw(parent_torso, croc_mat, teeth_mat, eye_mat):
    """Long slender Paleocene dyrosaurid skull + hinged LowerJaw + interlocking conical teeth + eyes!"""
    # Upper head + snout (origin at neck joint (0, 0.03, 0.56), extends z_rel = -0.06 .. +0.68)
    def head_prof(u, ang):
        z = -0.06 + u * 0.74
        # Broad cranial table at rear (z = 0..0.18), narrowing sharply into long dyrosaurid gharial-like snout!
        cranium = math.exp(-((z - 0.10) / 0.14) ** 2)
        tip_r = math.sqrt(max(0.02, 1.0 - smoothstep(0.60, 0.68, z) ** 2.2))
        # Subtle terminal snout rosette flare near nostrils (z = 0.62)
        rosette = math.exp(-((z - 0.61) / 0.055) ** 2) * 0.016
        half_w = (0.062 + cranium * 0.098 + rosette) * tip_r
        top_h = (0.044 + cranium * 0.064 + math.exp(-((z - 0.62) / 0.04) ** 2) * 0.012) * tip_r
        jaw_split = smoothstep(0.06, 0.14, z)
        bot_h = (0.088 * (1.0 - jaw_split) + 0.018 * jaw_split) * tip_r

        sa, ca = math.sin(ang), math.cos(ang)
        x = math.copysign(abs(sa) ** 0.88, sa) * half_w
        y = (ca ** 0.85) * top_h if ca >= 0 else -(abs(ca) ** 0.78) * bot_h
        # Raised bony supraorbital ridges crowning the eyes (z = 0.16..0.24, classic crocodilian silhouette in E1.jpg!)
        brow = math.exp(-((z - 0.19) / 0.052) ** 2) * math.exp(-((abs(sa) - 0.58) / 0.24) ** 2) * smoothstep(0.2, 0.8, ca)
        y += brow * 0.032
        x += math.copysign(brow * 0.010, sa)
        # Bony scale bosses along snout dorsum
        boss = noise(Vector((x * 28.0, z * 22.0, y * 28.0))) * 0.005 * max(0.0, ca)
        y += boss
        return x, y, z

    m_head, _ = build_loft_part("CrocHead", 34, 28, head_prof, uv_scale_u=0.75, uv_off_u=1.2)
    obj_head = bpy.data.objects.new("CrocHead", m_head)
    obj_head.location = gltf_v(0.0, 0.03, 0.54)
    obj_head.parent = parent_torso
    bpy.context.collection.objects.link(obj_head)
    obj_head.data.materials.append(croc_mat)
    bake_croc_ao(obj_head, lambda x, y, z: smoothstep(-0.01, -0.05, y))

    # Hinged LowerJaw (pivoted inside CrocHead at (0, -0.022, 0.08))
    def jaw_prof(u, ang):
        zr = -0.04 + u * 0.62
        cr = math.exp(-((zr - 0.02) / 0.12) ** 2)
        tip_r = math.sqrt(max(0.02, 1.0 - smoothstep(0.51, 0.58, zr) ** 2.2))
        half_w = (0.052 + cr * 0.088) * tip_r
        top_h = 0.016 * tip_r
        bot_h = (0.040 + cr * 0.032) * tip_r
        sa, ca = math.sin(ang), math.cos(ang)
        x = math.copysign(abs(sa) ** 0.88, sa) * half_w
        y = (ca ** 0.8) * top_h if ca >= 0 else -(abs(ca) ** 0.78) * bot_h
        return x, y, zr

    m_jaw, _ = build_loft_part("CrocLowerJaw", 24, 22, jaw_prof, uv_scale_u=0.6, uv_off_u=1.95)
    obj_jaw = bpy.data.objects.new("CrocLowerJaw", m_jaw)
    obj_jaw.location = gltf_v(0.0, -0.024, 0.07)
    obj_jaw.parent = obj_head
    bpy.context.collection.objects.link(obj_jaw)
    obj_jaw.data.materials.append(croc_mat)
    bake_croc_ao(obj_jaw, lambda x, y, z: smoothstep(0.005, -0.022, y))

    # Interlocking conical crocodilian teeth along upper & lower jaw margins (iconic E1.jpg detail!)
    def make_teeth_row(name, parent, z_start, z_end, w_start, w_end, y_base, dir_y, count):
        bm = bmesh.new()
        for side in (-1.0, 1.0):
            for k in range(count):
                t = k / max(1, count - 1)
                z = z_start + t * (z_end - z_start)
                x = side * (w_start + (w_end - w_start) * (t ** 0.65))
                flen = (0.020 + 0.012 * ((k % 3) == 1)) * (1.0 - 0.2 * t)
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

    make_teeth_row("CrocUpperTeeth", obj_head, 0.22, 0.62, 0.088, 0.048, -0.012, -1.0, 14)
    make_teeth_row("CrocLowerTeeth", obj_jaw, 0.14, 0.52, 0.078, 0.042, 0.008, 1.0, 13)

    # Raised golden-green crocodilian eye globes nestled beneath the bony supraorbital ridges
    bm_e = bmesh.new()
    for sx in (-1.0, 1.0):
        res = bmesh.ops.create_uvsphere(bm_e, u_segments=14, v_segments=10, radius=0.022)
        for v in res["verts"]:
            v.co += gltf_v(sx * 0.072, 0.082, 0.195)
    m_e = bpy.data.meshes.new("CrocEyesMesh")
    bm_e.to_mesh(m_e)
    bm_e.free()
    m_e.polygons.foreach_set("use_smooth", [True] * len(m_e.polygons))
    o_e = bpy.data.objects.new("CrocEyes", m_e)
    o_e.parent = obj_head
    bpy.context.collection.objects.link(o_e)
    o_e.data.materials.append(eye_mat)
    return obj_head, obj_jaw


def build_tail(parent_torso, croc_mat):
    """Long muscular laterally-compressed crocodilian tail with double->single serrated dorsal scute crests (E1.jpg!)."""
    def tail_prof(u, ang):
        # Extends backward from hip pivot (0, 0.01, -0.52) to z_rel = -1.26 m!
        zr = 0.04 - u * 1.30
        taper = (1.0 - u * 0.86) ** 0.92
        half_w = 0.148 * taper * (1.0 - 0.28 * smoothstep(0.3, 1.0, u))
        top_h = 0.132 * taper
        bot_h = 0.102 * taper

        sa, ca = math.sin(ang), math.cos(ang)
        x = math.copysign(abs(sa) ** 0.86, sa) * half_w
        y = (ca ** 0.85) * top_h if ca >= 0 else -(abs(ca) ** 0.78) * bot_h

        # Tall serrated crocodilian dorsal tail scutes: double crest proximally -> single tall rudder crest distally!
        if ca > 0.35:
            saw = (0.5 + 0.5 * math.sin(-zr * 38.0)) ** 1.7
            double_k = 1.0 - smoothstep(0.35, 0.65, u)
            single_k = smoothstep(0.35, 0.65, u)
            dbl = math.exp(-((abs(sa) - 0.24) / 0.10) ** 2) * double_k
            sgl = math.exp(-((abs(sa) / 0.12) ** 2)) * single_k
            crest = (dbl + sgl * 1.25) * (0.25 + 0.75 * saw) * smoothstep(0.35, 0.82, ca) * (1.0 - u * 0.45)
            y += crest * 0.056
        return x, y, zr

    mesh, meta = build_loft_part("CrocTail", 42, 28, tail_prof, uv_scale_u=1.35, uv_off_u=2.6)
    obj = bpy.data.objects.new("CrocTail", mesh)
    obj.location = gltf_v(0.0, 0.01, -0.52)
    obj.parent = parent_torso
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(croc_mat)
    bake_croc_ao(obj, lambda x, y, z: smoothstep(-0.02, -0.08, y))

    # TailWhipL / TailWhipR Shape Keys for dramatic thrashing struggle waves!
    obj.shape_key_add(name="Basis", from_mix=False)
    sk_l = obj.shape_key_add(name="TailWhipL", from_mix=False)
    sk_r = obj.shape_key_add(name="TailWhipR", from_mix=False)
    for vi, (u, _, x, y, zr) in enumerate(meta):
        bend = (u ** 1.6) * 0.48
        sk_l.data[vi].co = gltf_v(x + bend, y + abs(bend) * 0.12, zr + (u ** 1.8) * 0.08)
        sk_r.data[vi].co = gltf_v(x - bend, y + abs(bend) * 0.12, zr + (u ** 1.8) * 0.08)
    return obj


def build_limbs(parent_torso, croc_mat):
    """4 sprawling muscular crocodilian legs with bent elbows/knees & 4 splayed mud-gripping clawed toes (E1.jpg!)."""
    defs = [
        ("LegFL",  1.0,  0.19, -0.02,  0.34, 0.92),
        ("LegFR", -1.0, -0.19, -0.02,  0.34, 0.92),
        ("LegBL",  1.0,  0.18, -0.02, -0.38, 1.08),
        ("LegBR", -1.0, -0.18, -0.02, -0.38, 1.08),
    ]
    for name, sx, px, py, pz, sc in defs:
        bm = bmesh.new()
        # Sprawled reptilian limb spline: shoulder -> outward elbow -> downward forearm -> splayed flat foot
        is_front = pz > 0
        pts = [
            Vector((0.0, 0.02, 0.0)),
            Vector((sx * 0.15 * sc, 0.01, (0.04 if is_front else -0.08) * sc)),
            Vector((sx * 0.22 * sc, -0.07 * sc, (0.10 if is_front else -0.02) * sc)),
            Vector((sx * 0.25 * sc, -0.125 * sc, (0.18 if is_front else 0.08) * sc)),
        ]
        rads = [0.072 * sc, 0.056 * sc, 0.044 * sc, 0.036 * sc]

        # Sweep smooth leg tube
        rings = []
        n_rad = 12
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
        # Cap foot pad
        f_end = pts[-1]
        c_foot = bm.verts.new(gltf_v(f_end.x, f_end.y, f_end.z + 0.02))
        for j in range(n_rad):
            jn = (j + 1) % n_rad
            bm.faces.new((rings[-1][j], c_foot, rings[-1][jn]))

        # Add 4 splayed crocodilian clawed toes digging into the mud!
        for t_idx in range(4):
            ang = (-0.55 + (t_idx / 3.0) * 1.15) * sx
            t_dir = Vector((math.sin(ang) * 0.7 + sx * 0.35, -0.14, math.cos(ang))).normalized()
            t_len = 0.095 * sc
            t_base = f_end + Vector((0, -0.008, 0))
            t_mid = t_base + t_dir * (t_len * 0.65)
            t_tip = t_base + t_dir * t_len + Vector((0, -0.015, 0))
            tr0, tr1 = [], []
            for j in range(6):
                a = (j / 6.0) * math.tau
                off = Vector((math.cos(a), math.sin(a) * 0.7, 0)) * 0.014
                tr0.append(bm.verts.new(gltf_v(t_base.x + off.x, t_base.y + off.y, t_base.z)))
                tr1.append(bm.verts.new(gltf_v(t_mid.x + off.x * 0.65, t_mid.y + off.y * 0.65, t_mid.z)))
            v_tip = bm.verts.new(gltf_v(t_tip.x, t_tip.y, t_tip.z))
            for j in range(6):
                jn = (j + 1) % 6
                bm.faces.new((tr0[j], tr1[j], tr1[jn], tr0[jn]))
                bm.faces.new((tr1[j], v_tip, tr1[jn]))

        ensure_outward_normals(bm, gltf_v(sx * 0.12, -0.05, 0.05))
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
    teeth_mat = make_mat("CrocTeeth", (0.86, 0.82, 0.70, 1.0), rough=0.22, use_vc=False)
    eye_mat = make_mat("CrocEye", (0.62, 0.56, 0.22, 1.0), rough=0.05, use_vc=False)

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
