"""
SERPENT LAB — Blender Sculpted Paleocene Titanoboa Skull (public/models/titanoboa_head.glb)
Matches docs/art/frames/C1.jpg & B1.jpg:
  - Heavy triangular boa skull with flared temporal jaw angles, blunt squared-off snout,
    depressed dorsal crown groove, hooded supraorbital brow ridges, recessed eye sockets,
    dorsal-lateral nostrils, and 6 sculpted upper labial heat pits per flank.
  - Independent articulated LowerJaw (pivoted at exact quadrate hinge for kinetic gape),
    curved aglyphous constrictor teeth (UpperTeeth & LowerTeeth), dark plum InnerMouth,
    domed EyeLeft/EyeRight spheres, and slender bifurcated ForkedTongue.
  - glTF Shape Keys: BrowTense & SnoutFlare on UpperSkull; ThroatSwell & JawSpread on LowerJaw;
    TongueCurl on ForkedTongue.
  - Baked BVH vertex AO (COLOR_0 RGB) + anatomical ventral/lip mask (COLOR_0 A) for seamless
    neck-to-skull scale & cream-lip shader transition.

Coordinate convention:
  Written in glTF/Three.js space (+X left, +Y up, +Z forward from occipital neck collar to snout)
  and converted to Blender Z-up via gltf_v(x, y, z) = (x, -z, y) so export_yup=True lands exact!

Run: /Users/joeasare/.local/bin/blender -b -P tools/blender/titanoboa_head.py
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
PREVIEW_IMG = "/Users/joeasare/3d-pipeline/serpent-lab/artifacts/lab/head_sculpt_check.png"
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(os.path.dirname(PREVIEW_IMG), exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def gltf_v(x, y, z):
    """Convert glTF (+X left, +Y up, +Z forward) -> Blender (+X, -Z, +Y)."""
    return Vector((x, -z, y))


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def make_vc_material(name, base_rgba=(0.35, 0.38, 0.28, 1.0), rough=0.45, use_vc=True):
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


def ensure_outward_normals(bm, ref_center):
    """Guarantee closed mesh faces point strictly outward from ref_center (never inverted!)."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    dot_sum = sum(f.normal.dot(f.calc_center_median() - ref_center) for f in bm.faces)
    if dot_sum < 0.0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.normal_update()


def bake_head_ao(obj, ventral_fn):
    """Bake BVH hemisphere AO into COLOR_0.R and ventral/cream-lip mask into COLOR_0.G (survives VEC3 glTF export!)."""
    mesh = obj.data
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bvh = BVHTree.FromBMesh(bm)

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
            hit = bvh.ray_cast(p + n * 0.0025, wdir, 0.20)
            if hit[0] is not None:
                occ += 1.0 - min(1.0, hit[3] / 0.20) * 0.75
        v_ao[i] = max(0.22, min(1.0, 1.0 - (occ / n_rays) * 0.85))
        # Convert back to glTF coords (x, y_up=p.z, z_fwd=-p.y) for semantic mask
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


def build_upper_skull():
    """
    Sculpt a closed high-detail Titanoboa upper cranium + neck-collar sleeve.
    Local origin (0,0,0) = occipital atlas joint where spine j[0] attaches!
    Extends from z = -0.22 (overlapping neck sleeve) to z = +0.52 (blunt rounded boa snout).
    """
    bm = bmesh.new()
    n_len = 46
    n_rad = 44

    # Eye sockets & nostrils & 6 labial heat pit centers (in glTF space)
    eye_z, eye_y, eye_x = 0.265, 0.056, 0.132
    nos_z, nos_y, nos_x = 0.455, 0.048, 0.056
    pit_zs = [0.275, 0.312, 0.348, 0.382, 0.415, 0.445]

    rings = []
    uv_meta = []  # store (u_len, v_ang) per vertex for clean UVs + shape keys

    for iz in range(n_len):
        u = iz / (n_len - 1)  # 0 = rear neck collar (-0.22), 1 = snout tip (+0.52)
        z = -0.22 + u * 0.74

        # Longitudinal profile: sleek neck -> broad triangular boa jaw flare -> blunt squared-off snout
        neck_to_jaw = smoothstep(-0.20, 0.06, z)
        jaw_flare = math.exp(-((z - 0.055) / 0.115) ** 2) * 0.068
        snout_taper = 1.0 - smoothstep(0.06, 0.50, z) * 0.46
        tip_round = math.sqrt(max(0.02, 1.0 - smoothstep(0.45, 0.52, z) ** 2.2))

        half_w = (0.172 * (1.0 - 0.04 * (1.0 - neck_to_jaw)) * snout_taper + jaw_flare) * tip_round
        top_h = (0.148 * (1.0 - smoothstep(0.02, 0.50, z) * 0.36) + math.exp(-((z - 0.04) / 0.14) ** 2) * 0.026) * tip_round
        # Under-surface: full cylinder in neck (z < 0.03), then flattens into upper palate / lip margin (z >= 0.05)
        jaw_split = smoothstep(0.00, 0.08, z)
        bot_h = (0.145 * (1.0 - jaw_split) + 0.036 * jaw_split) * tip_round

        # Subtle snout slope downward toward rostral tip (matches C1.jpg predator silhouette)
        y_center = -smoothstep(0.08, 0.50, z) * 0.024

        ring = []
        for ir in range(n_rad):
            # ang = 0 -> top dorsal centerline (+Y), pi/2 -> left (+X), pi -> ventral (-Y), 3pi/2 -> right (-X)
            v = ir / n_rad
            ang = v * math.tau
            sa = math.sin(ang)  # -1..+1 left/right
            ca = math.cos(ang)  # +1 top, -1 bottom

            # Cross-section shape: slightly squared upper snout, flattened crown, recessed upper palate inside mouth
            sq_x = math.copysign(abs(sa) ** 0.86, sa)
            if ca >= 0.0:
                y = y_center + (ca ** 0.84) * top_h
            else:
                # Inside mouth (z > 0.06): create a lip rim at the sides and arched palate cavity in center!
                lip_rim = smoothstep(0.45, 0.92, abs(sa))
                palate_arch = (1.0 - lip_rim) * jaw_split * 0.042
                y = y_center - (abs(ca) ** 0.78) * bot_h + palate_arch
            x = sq_x * half_w

            # 1. Subtle median frontal sulcus (groove between crown plates on top of skull, C1!)
            crown_m = smoothstep(0.65, 0.98, ca) * smoothstep(0.02, 0.16, z) * (1.0 - smoothstep(0.38, 0.49, z))
            y -= crown_m * math.exp(-((abs(sa) / 0.14) ** 2)) * 0.011

            # 2. Prominent hooded supraorbital brow ridge arching over each eye socket (C1!)
            d_brow_z = (z - (eye_z + 0.005)) / 0.072
            brow_lat = math.exp(-((abs(sa) - 0.68) / 0.24) ** 2) * smoothstep(0.15, 0.72, ca)
            brow_bump = math.exp(-d_brow_z * d_brow_z) * brow_lat
            x += math.copysign(brow_bump * 0.020, sa)
            y += brow_bump * 0.022

            # 3. Recessed orbital socket cavity + sculpted scaly circumorbital eyelid rim (C1.jpg!)
            d_eye = math.hypot((z - eye_z) / 0.046, (y - eye_y) / 0.042)
            if d_eye < 1.45 and abs(sa) > 0.45:
                lat_k = smoothstep(0.45, 0.78, abs(sa))
                sock = (1.0 - smoothstep(0.18, 1.05, d_eye)) * lat_k
                x -= math.copysign(sock * 0.032, sa)
                # Raised circumorbital scaly ring framing the amber eye cleanly
                lid_ring = math.exp(-((d_eye - 1.06) / 0.16) ** 2) * lat_k
                x += math.copysign(lid_ring * 0.009, sa)
                y += lid_ring * (0.005 if y > eye_y else -0.003)

            # 4. Prominent muscular temporal/quadrate cheek ridges behind the eye (triangular boa silhouette!)
            cheek = math.exp(-((z - 0.085) / 0.095) ** 2) * math.exp(-((abs(sa) - 0.92) / 0.22) ** 2) * smoothstep(-0.35, 0.45, ca)
            x += math.copysign(cheek * 0.018, sa)

            # 5. Sculpted recessed nostrils near dorsal-lateral snout tip (C1!)
            d_nos = math.hypot((z - nos_z) / 0.022, (y - nos_y) / 0.017)
            if d_nos < 1.3 and abs(sa) > 0.25 and ca > 0.15:
                ns = 1.0 - smoothstep(0.25, 1.15, d_nos)
                x -= math.copysign(ns * 0.014, sa)
                y -= ns * 0.011

            # 6. Six sculpted upper labial thermoreceptor heat pits + stepped supralabial shields (signature C1.jpg detail!)
            if z > 0.22 and z < 0.48 and abs(sa) > 0.52 and ca < 0.38 and ca > -0.55:
                lip_y_band = math.exp(-((y - (y_center - 0.008)) / 0.022) ** 2)
                for pz in pit_zs:
                    dp = abs(z - pz) / 0.0135
                    if dp < 1.3:
                        pit = (1.0 - smoothstep(0.18, 1.12, dp)) * lip_y_band
                        x -= math.copysign(pit * 0.017, sa)
                # Stepped individual supralabial lip shields between heat pits
                scallop = (abs(math.sin((z - 0.255) * 90.0)) ** 0.7 - 0.4) * 0.0055 * lip_y_band
                x += math.copysign(scallop, sa)

            # 7. Subtle rostral notch right at front center of upper lip (passage for forked tongue!)
            if z > 0.47 and abs(sa) < 0.22 and ca < 0.1:
                notch = (1.0 - smoothstep(0.0, 0.22, abs(sa))) * smoothstep(0.47, 0.515, z)
                y += notch * 0.012

            # 8. Sculpted anatomical cranial head shields (frontal, parietal, supraocular & prefrontal plates, C1.jpg!)
            if z > -0.02 and ca > -0.22:
                # Hexagonal / rectangular shield plate grooves across flat dorsal skull table
                crown_k = smoothstep(0.35, 0.85, ca) * smoothstep(0.02, 0.48, z)
                plate_z = abs(math.sin(z * 48.0 + abs(x) * 14.0)) ** 0.45
                plate_x = abs(math.sin(abs(x) * 58.0 + z * 8.0)) ** 0.45
                shield = (plate_z * plate_x - 0.35) * 0.0068 * crown_k
                n_plate = noise(Vector((x * 26.0, z * 24.0, y * 26.0)))
                relief = shield + (n_plate * 0.0038) * (0.4 + 0.6 * smoothstep(0.0, 0.3, ca))
                x += math.copysign(relief * abs(sa), sa)
                y += relief * max(0.0, ca)

            # Smooth continuous rear collar matching body rad[0] = 0.168 m seamlessly!
            if z < -0.16:
                tuck = smoothstep(-0.16, -0.22, z)
                x *= 1.0 - tuck * 0.04
                y = y_center + (y - y_center) * (1.0 - tuck * 0.04)

            vert = bm.verts.new(gltf_v(x, y, z))
            ring.append(vert)
            uv_meta.append((u, v, x, y, z, ca, sa))
        rings.append(ring)

    # Stitch side quads
    for iz in range(n_len - 1):
        rA, rB = rings[iz], rings[iz + 1]
        for ir in range(n_rad):
            irn = (ir + 1) % n_rad
            bm.faces.new((rA[ir], rB[ir], rB[irn], rA[irn]))

    # Cap snout tip cleanly
    tip_c = bm.verts.new(gltf_v(0.0, -0.016, 0.525))
    uv_meta.append((1.0, 0.0, 0.0, -0.016, 0.525, 1.0, 0.0))
    last = rings[-1]
    for ir in range(n_rad):
        irn = (ir + 1) % n_rad
        bm.faces.new((last[ir], tip_c, last[irn]))

    # Cap rear collar cleanly
    rear_c = bm.verts.new(gltf_v(0.0, 0.0, -0.22))
    uv_meta.append((0.0, 0.0, 0.0, 0.0, -0.22, 0.0, 0.0))
    first = rings[0]
    for ir in range(n_rad):
        irn = (ir + 1) % n_rad
        bm.faces.new((first[irn], rear_c, first[ir]))

    ensure_outward_normals(bm, gltf_v(0.0, 0.02, 0.15))
    mesh = bpy.data.meshes.new("UpperSkullMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

    # Write continuous UVMap matching body skin UV orientation:
    # UV.x = longitudinal arc-meters (0 at snout tip -> 0.74 at neck collar, seamlessly matching body u!),
    # UV.y = circumferential wrap [0..1] (0 = dorsal crest, 0.5 = ventral belly!)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    n_loops = len(mesh.loops)
    v_idx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", v_idx)
    uvs = np.empty((n_loops, 2), dtype=np.float32)
    for li, vi in enumerate(v_idx):
        u_l, v_a = uv_meta[vi][0], uv_meta[vi][1]
        # Map snout (u=1) -> -0.52 m, occipital neck (u=0) -> +0.22 m so scales align continuously with body!
        uvs[li, 0] = (1.0 - u_l) * 0.74
        uvs[li, 1] = v_a
    uv_layer.data.foreach_set("uv", uvs.ravel())

    obj = bpy.data.objects.new("UpperSkull", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(make_vc_material("TitanoboaHeadMat", rough=0.38, use_vc=True))

    # Bake BVH AO + ventral/lip mask (1 = cream lower lip/throat, 0 = dark olive/bronze crown)
    bake_head_ao(obj, lambda x, y, z: smoothstep(-0.02, -0.095, y) * (1.0 - smoothstep(0.05, 0.14, z) * 0.75))

    # Add glTF Shape Keys: Basis, BrowTense, SnoutFlare
    obj.shape_key_add(name="Basis", from_mix=False)
    sk_brow = obj.shape_key_add(name="BrowTense", from_mix=False)
    sk_snout = obj.shape_key_add(name="SnoutFlare", from_mix=False)
    for vi, meta in enumerate(uv_meta):
        _, _, x, y, z, ca, sa = meta
        b_k = math.exp(-((z - 0.27) / 0.068) ** 2) * math.exp(-((abs(sa) - 0.68) / 0.25) ** 2) * smoothstep(0.15, 0.7, ca)
        sk_brow.data[vi].co = gltf_v(x + math.copysign(b_k * 0.008, sa), y - b_k * 0.015, z + b_k * 0.006)
        s_k = smoothstep(0.32, 0.48, z) * smoothstep(0.3, 0.95, abs(sa))
        sk_snout.data[vi].co = gltf_v(x + math.copysign(s_k * 0.010, sa), y + s_k * 0.005, z)

    return obj


def build_lower_jaw():
    """
    Independent articulated LowerJaw pivoted at exact quadrate hinge (0, -0.030, 0.035) in glTF space!
    Rotating jaw.rotation.x > 0 opens the mouth downward cleanly with recurved dentary teeth.
    """
    pivot_gltf = (0.0, -0.030, 0.035)
    bm = bmesh.new()
    n_len = 28
    n_rad = 32

    rings = []
    uv_meta = []
    for iz in range(n_len):
        u = iz / (n_len - 1)  # 0 = hinge throat (-0.06 rel), 1 = chin tip (+0.455 rel -> z_world = +0.49)
        zr = -0.06 + u * 0.515
        zw = pivot_gltf[2] + zr

        taper = 1.0 - smoothstep(0.0, 0.46, zr) * 0.54
        tip_r = math.sqrt(max(0.02, 1.0 - smoothstep(0.38, 0.455, zr) ** 2.2))
        half_w = (0.168 * taper + math.exp(-((zr - 0.02) / 0.09) ** 2) * 0.032) * tip_r
        # Muscular gular/throat depth under jaw, tapering forward to clean boa chin
        depth = (0.095 * (1.0 - smoothstep(0.0, 0.44, zr) * 0.52) + 0.022 * math.exp(-((zr + 0.01) / 0.09) ** 2)) * tip_r
        top_h = 0.018 * tip_r

        ring = []
        for ir in range(n_rad):
            v = ir / n_rad
            ang = v * math.tau
            sa = math.sin(ang)
            ca = math.cos(ang)
            x = math.copysign(abs(sa) ** 0.88, sa) * half_w
            if ca >= 0.0:
                # Top mouth floor: slightly recessed central trough for tongue & glottis
                rim = smoothstep(0.55, 0.92, abs(sa))
                y = top_h * (0.35 + 0.65 * rim) - (1.0 - rim) * 0.018 * smoothstep(0.04, 0.36, zr)
            else:
                y = -(abs(ca) ** 0.80) * depth
            ring.append(bm.verts.new(gltf_v(x, y, zr)))
            uv_meta.append((u, v, x, y, zr, zw, ca, sa))
        rings.append(ring)

    for iz in range(n_len - 1):
        rA, rB = rings[iz], rings[iz + 1]
        for ir in range(n_rad):
            irn = (ir + 1) % n_rad
            bm.faces.new((rA[ir], rB[ir], rB[irn], rA[irn]))

    tip_c = bm.verts.new(gltf_v(0.0, -0.012, 0.460))
    uv_meta.append((1.0, 0.5, 0.0, -0.012, 0.460, pivot_gltf[2] + 0.460, -1.0, 0.0))
    last = rings[-1]
    for ir in range(n_rad):
        irn = (ir + 1) % n_rad
        bm.faces.new((last[ir], tip_c, last[irn]))

    rear_c = bm.verts.new(gltf_v(0.0, -0.03, -0.06))
    uv_meta.append((0.0, 0.5, 0.0, -0.03, -0.06, pivot_gltf[2] - 0.06, -1.0, 0.0))
    first = rings[0]
    for ir in range(n_rad):
        irn = (ir + 1) % n_rad
        bm.faces.new((first[irn], rear_c, first[ir]))

    ensure_outward_normals(bm, gltf_v(0.0, -0.03, 0.16))
    mesh = bpy.data.meshes.new("LowerJawMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

    uv_layer = mesh.uv_layers.new(name="UVMap")
    n_loops = len(mesh.loops)
    v_idx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", v_idx)
    uvs = np.empty((n_loops, 2), dtype=np.float32)
    for li, vi in enumerate(v_idx):
        u_l, v_a = uv_meta[vi][0], uv_meta[vi][1]
        uvs[li, 0] = (1.0 - u_l) * 0.52 + 0.04
        # Map underside of lower jaw around v = 0.5 so cream ventral scute shader paints chin/throat cleanly!
        uvs[li, 1] = 0.5 + (v_a - 0.5) * 0.42
    uv_layer.data.foreach_set("uv", uvs.ravel())

    obj = bpy.data.objects.new("LowerJaw", mesh)
    obj.location = gltf_v(*pivot_gltf)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(make_vc_material("TitanoboaJawMat", rough=0.38, use_vc=True))

    # Ventral/cream mask = 1 on exterior chin/infralabials, 0 on inner fleshy mouth floor (ca > 0.35)!
    bake_head_ao(obj, lambda x, y, z: smoothstep(0.015, -0.025, y))

    # Shape keys: ThroatSwell (costal hiss/inhale) + JawSpread (kinetic mandible splay)
    obj.shape_key_add(name="Basis", from_mix=False)
    sk_swell = obj.shape_key_add(name="ThroatSwell", from_mix=False)
    sk_spread = obj.shape_key_add(name="JawSpread", from_mix=False)
    for vi, meta in enumerate(uv_meta):
        _, _, x, y, zr, _, ca, sa = meta
        sw_k = math.exp(-((zr - 0.08) / 0.14) ** 2) * smoothstep(0.0, -0.85, ca)
        sk_swell.data[vi].co = gltf_v(x * (1.0 + sw_k * 0.14), y - sw_k * 0.042, zr)
        sp_k = smoothstep(-0.02, 0.35, zr)
        sk_spread.data[vi].co = gltf_v(x * (1.0 + sp_k * 0.20), y, zr)

    return obj, pivot_gltf


def add_curved_tooth(bm, base_gltf, tip_dir_gltf, length, rad):
    """Build one sharp backward-curved aglyphous boa fang."""
    rings = []
    segs = 5
    radial = 6
    b = Vector(base_gltf)
    d = Vector(tip_dir_gltf).normalized()
    # Curve gently backward (-Z in glTF)
    back = Vector((0.0, 0.0, -1.0))
    side = d.cross(back)
    if side.length < 1e-4:
        side = Vector((1.0, 0.0, 0.0))
    side.normalize()
    up_perp = side.cross(d).normalized()

    for i in range(segs):
        t = i / segs
        p = b + d * (t * length) + back * (t * t * length * 0.42)
        r = rad * (1.0 - t * 0.85)
        ring = []
        for j in range(radial):
            a = (j / radial) * math.tau
            q = p + (side * math.cos(a) + up_perp * math.sin(a)) * r
            ring.append(bm.verts.new(gltf_v(q.x, q.y, q.z)))
        rings.append(ring)
    tip_p = b + d * length + back * (length * 0.48)
    tip_v = bm.verts.new(gltf_v(tip_p.x, tip_p.y, tip_p.z))
    for i in range(segs - 1):
        for j in range(radial):
            jn = (j + 1) % radial
            bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][jn], rings[i][jn]))
    for j in range(radial):
        jn = (j + 1) % radial
        bm.faces.new((rings[-1][j], tip_v, rings[-1][jn]))


def build_teeth(lower_jaw, pivot_gltf):
    """Upper maxillary + lower dentary rows of recurved ivory boa teeth, cleanly tucked inside closed lips!"""
    tooth_mat = make_vc_material("TeethIvory", (0.86, 0.82, 0.72, 1.0), rough=0.22, use_vc=False)

    bm_u = bmesh.new()
    for side in (-1.0, 1.0):
        for k in range(9):
            t = k / 8.0
            z = 0.13 + t * 0.29
            # Medial to upper lip margin so teeth stay 100% hidden when mouth is closed (C1.jpg!)
            x = side * (0.098 - t * 0.052)
            y = -0.012 - t * 0.012
            flen = 0.018 + 0.014 * math.sin(t * math.pi * 0.85)
            add_curved_tooth(bm_u, (x, y, z), (-side * 0.18, -1.0, -0.42), flen, 0.0036)
    m_u = bpy.data.meshes.new("UpperTeethMesh")
    bm_u.to_mesh(m_u)
    bm_u.free()
    m_u.polygons.foreach_set("use_smooth", [True] * len(m_u.polygons))
    obj_u = bpy.data.objects.new("UpperTeeth", m_u)
    bpy.context.collection.objects.link(obj_u)
    obj_u.data.materials.append(tooth_mat)

    bm_l = bmesh.new()
    for side in (-1.0, 1.0):
        for k in range(8):
            t = k / 7.0
            zr = 0.08 + t * 0.28
            x = side * (0.088 - t * 0.048)
            y = 0.004
            flen = 0.015 + 0.011 * math.sin(t * math.pi * 0.85)
            add_curved_tooth(bm_l, (x, y, zr), (-side * 0.12, 1.0, -0.42), flen, 0.0032)
    m_l = bpy.data.meshes.new("LowerTeethMesh")
    bm_l.to_mesh(m_l)
    bm_l.free()
    m_l.polygons.foreach_set("use_smooth", [True] * len(m_l.polygons))
    obj_l = bpy.data.objects.new("LowerTeeth", m_l)
    obj_l.parent = lower_jaw
    bpy.context.collection.objects.link(obj_l)
    obj_l.data.materials.append(tooth_mat)


def build_eyes():
    """Smooth high-res reptilian eye globes seated cleanly inside the hooded supraorbital sockets."""
    eye_mat = make_vc_material("AmberSlitEye", (0.72, 0.48, 0.12, 1.0), rough=0.06, use_vc=True)
    for name, sx in (("EyeLeft", 1.0), ("EyeRight", -1.0)):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=0.0365)
        mesh = bpy.data.meshes.new(f"{name}Mesh")
        bm.to_mesh(mesh)
        bm.free()
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

        # Create BOTH UVMap and COLOR_0 before fetching data refs (prevents Blender 4.2 reallocation invalidation!)
        mesh.uv_layers.new(name="UVMap")
        col_attr = mesh.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")

        n_loops = len(mesh.loops)
        v_idx = np.empty(n_loops, dtype=np.int32)
        mesh.loops.foreach_get("vertex_index", v_idx)
        cos = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", cos)
        pts = cos.reshape((-1, 3))[v_idx]

        # In glTF space: eye looks mostly sideways (+X for left, -X for right) and slightly forward (+Z = -Y_blender)
        uvs = np.empty((n_loops, 2), dtype=np.float32)
        u_fwd = -pts[:, 1] * sx  # + = toward snout, - = toward rear
        v_up = pts[:, 2]         # + = up
        out_k = pts[:, 0] * sx   # + = outward corneal dome
        uvs[:, 0] = 0.5 + (u_fwd / 0.0365) * 0.48
        uvs[:, 1] = 0.5 + (v_up / 0.0365) * 0.48
        mesh.uv_layers.active.data.foreach_set("uv", uvs.ravel())

        rgba = np.ones((n_loops, 4), dtype=np.float32)
        rgba[:, 0] = np.clip((out_k / 0.0365) * 0.5 + 0.5, 0.0, 1.0)
        rgba[:, 1] = rgba[:, 0]
        rgba[:, 2] = rgba[:, 0]
        col_attr.data.foreach_set("color", rgba.ravel())
        mesh.validate()

        obj = bpy.data.objects.new(name, mesh)
        # Position cleanly nested beneath the hooded brow ridge (C1.jpg!)
        obj.location = gltf_v(sx * 0.114, 0.052, 0.264)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(eye_mat)


def build_forked_tongue():
    """Slender dark charcoal-plum bifurcated snake tongue extending from rostral sheath (C1.jpg!)."""
    bm = bmesh.new()

    def sweep_tine(pts, rads, seg_r=8):
        rings = []
        for i, p in enumerate(pts):
            t = (pts[min(len(pts) - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
            up = Vector((0, 1, 0))
            side = t.cross(up).normalized()
            u2 = side.cross(t).normalized()
            r = rads[i]
            ring = []
            for j in range(seg_r):
                a = (j / seg_r) * math.tau
                q = p + (side * math.cos(a) + u2 * math.sin(a) * 0.65) * r
                ring.append(bm.verts.new(gltf_v(q.x, q.y, q.z)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            for j in range(seg_r):
                jn = (j + 1) % seg_r
                bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][jn], rings[i][jn]))
        tip = bm.verts.new(gltf_v(pts[-1].x, pts[-1].y, pts[-1].z + 0.004))
        for j in range(seg_r):
            jn = (j + 1) % seg_r
            bm.faces.new((rings[-1][j], tip, rings[-1][jn]))

    # Main stem (z = 0 .. 0.19)
    stem_pts = [Vector((0.0, -0.004 * (i / 8.0), i / 8.0 * 0.19)) for i in range(9)]
    stem_r = [0.0095 * (1.0 - 0.35 * (i / 8.0)) for i in range(9)]
    sweep_tine(stem_pts, stem_r)

    # Bifurcated fork tines (z = 0.185 .. 0.285)
    for sx in (-1.0, 1.0):
        t_pts = [
            Vector((sx * 0.002, -0.004, 0.185)),
            Vector((sx * 0.014, -0.006, 0.220)),
            Vector((sx * 0.028, -0.010, 0.255)),
            Vector((sx * 0.040, -0.015, 0.286)),
        ]
        t_r = [0.0052, 0.0038, 0.0024, 0.0009]
        sweep_tine(t_pts, t_r, seg_r=6)

    ensure_outward_normals(bm, gltf_v(0.0, -0.005, 0.14))
    mesh = bpy.data.meshes.new("ForkedTongueMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

    obj = bpy.data.objects.new("ForkedTongue", mesh)
    obj.location = gltf_v(0.0, -0.024, 0.44)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(make_vc_material("TongueMat", (0.07, 0.045, 0.055, 1.0), rough=0.14, use_vc=False))

    # Shape key: TongueCurl (rapid vertical flick curl!)
    obj.shape_key_add(name="Basis", from_mix=False)
    sk = obj.shape_key_add(name="TongueCurl", from_mix=False)
    for vi, v in enumerate(mesh.vertices):
        # Remember Blender -Y is glTF +Z (distance along tongue)
        zf = max(0.0, -v.co.y)
        curl = (zf / 0.28) ** 1.7
        sk.data[vi].co = Vector((v.co.x, v.co.y + curl * 0.012, v.co.z + curl * 0.055))
    return obj


def render_diagnostic_preview():
    """Quick Cycles CPU 3/4 check render in Blender (safe headless on macOS) to verify skull silhouette."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 768
    scene.render.resolution_y = 432
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = PREVIEW_IMG

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 65
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = gltf_v(0.72, 0.20, 0.80)
    direction = gltf_v(0.0, 0.01, 0.24) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    for name, loc, energy, color in (
        ("Key", (1.2, 1.0, 1.0), 80.0, (1.0, 0.92, 0.78)),
        ("Fill", (-1.4, 0.6, 0.4), 28.0, (0.72, 0.84, 0.82)),
        ("Rim", (-0.3, 0.9, -1.2), 45.0, (0.85, 0.92, 0.88)),
    ):
        ld = bpy.data.lights.new(name, type="POINT")
        ld.energy = energy
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        lo.location = gltf_v(*loc)
        scene.collection.objects.link(lo)

    world = bpy.data.worlds.new("PreviewWorld")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.04, 0.055, 0.045, 1.0)
    scene.world = world
    bpy.ops.render.render(write_still=True)


def main():
    clear_scene()
    upper = build_upper_skull()
    lower, pivot_gltf = build_lower_jaw()
    build_teeth(lower, pivot_gltf)
    build_eyes()
    build_forked_tongue()

    # Export clean glTF BEFORE creating preview lights/camera!
    out_glb = os.path.join(OUT_DIR, "titanoboa_head.glb")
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
