"""
SERPENT LAB — Milestone 5 Hyper-Realism Paleocene Titanoboa Skull (public/models/titanoboa_head.glb)
Upgrades over M4 (matching docs/art/frames/C1.jpg & B1.jpg):
  - Fixed circumferential UV seam wrap (duplicated seam column n_rad+1 -> zero midline scale pinch!)
  - Eliminated rostral pole pinch with rounded blunt boa snout geometry & higher mesh density (64x56)
  - Deeper hooded supraorbital brow ridges, scaly circumorbital eyelid collar, recessed nostrils,
    and 6 sharply carved labial thermoreceptor heat pits between stepped supralabial lip plates
  - Dedicated wet inner-mouth mucosa mask (COLOR_0.B = 1 inside palate/mouth floor -> ZERO scales inside mouth!),
    sculpted palatal grooves, lower glottis breathing tube, animated elastic BuccalWeb jaw-corner membranes
    (Shape Key: JawOpen), and translucent SalivaStrands (Shape Key: JawOpen)
  - Dual-layer recessed eyes: EyeLeft/EyeRight (concave iris globe seated deeper under brow hood) +
    CorneaLeft/CorneaRight (glossy domed spectacle/brille shell for crisp wet catchlights)
  - Relative derived output paths (portable across hosts)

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

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(ROOT_DIR, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)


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
    """Guarantee closed mesh faces point strictly outward from ref_center."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    dot_sum = sum(f.normal.dot(f.calc_center_median() - ref_center) for f in bm.faces)
    if dot_sum < 0.0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.normal_update()


def bake_head_ao(obj, ventral_fn, mucosa_fn):
    """
    Bake BVH hemisphere AO into COLOR_0.R, ventral/chin mask into COLOR_0.G,
    and wet inner-mouth mucosa mask into COLOR_0.B (survives VEC3 glTF export!).
    """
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
    n_rays = 28
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for k in range(n_rays):
        y = (k + 0.5) / n_rays
        rr = math.sqrt(max(0.0, 1.0 - y * y))
        th = golden * k
        dirs.append(Vector((math.cos(th) * rr, math.sin(th) * rr, y)))

    n_verts = len(mesh.vertices)
    v_ao = np.ones(n_verts, dtype=np.float32)
    v_vent = np.zeros(n_verts, dtype=np.float32)
    v_muc = np.zeros(n_verts, dtype=np.float32)

    for i, v in enumerate(mesh.vertices):
        p = v.co
        n = v.normal.normalized()
        up = Vector((0, 0, 1)) if abs(n.z) < 0.92 else Vector((1, 0, 0))
        t1 = n.cross(up).normalized()
        t2 = n.cross(t1).normalized()
        occ = 0.0
        for d in dirs:
            wdir = t1 * d.x + t2 * d.y + n * d.z
            hit = bvh.ray_cast(p + n * 0.0022, wdir, 0.22)
            if hit[0] is not None:
                occ += 1.0 - min(1.0, hit[3] / 0.22) * 0.78
        v_ao[i] = max(0.18, min(1.0, 1.0 - (occ / n_rays) * 0.88))
        # Convert back to glTF coords (x, y_up=p.z, z_fwd=-p.y) & normal (nx, ny=n.z, nz=-n.y)
        gx, gy, gz = p.x, p.z, -p.y
        gnx, gny, gnz = n.x, n.z, -n.y
        v_vent[i] = max(0.0, min(1.0, ventral_fn(i, gx, gy, gz, gnx, gny, gnz)))
        v_muc[i] = max(0.0, min(1.0, mucosa_fn(i, gx, gy, gz, gnx, gny, gnz)))

    bm.free()

    n_loops = len(mesh.loops)
    v_idx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", v_idx)
    rgba = np.empty((n_loops, 4), dtype=np.float32)
    rgba[:, 0] = v_ao[v_idx]
    rgba[:, 1] = v_vent[v_idx]
    rgba[:, 2] = v_muc[v_idx]
    rgba[:, 3] = 1.0
    col_attr.data.foreach_set("color", rgba.ravel())


def build_upper_skull():
    """
    Sculpt a closed high-detail Titanoboa upper cranium + neck-collar sleeve.
    Local origin (0,0,0) = occipital atlas joint where spine j[0] attaches!
    Uses n_rad + 1 seam-duplicated rings so UV.y spans [0.0 .. 1.0] cleanly with ZERO midline wrap artifacts!
    """
    bm = bmesh.new()
    n_len = 64
    n_rad = 56

    eye_z, eye_y, eye_x = 0.265, 0.056, 0.130
    nos_z, nos_y, nos_x = 0.456, 0.048, 0.055
    pit_zs = [0.276, 0.312, 0.348, 0.382, 0.415, 0.445]

    rings = []
    uv_meta = []  # (u_len, v_ang, x, y, z, ca, sa)

    for iz in range(n_len):
        u = iz / (n_len - 1)  # 0 = rear neck collar (-0.22), 1 = snout tip (+0.52)
        z = -0.22 + u * 0.74

        neck_to_jaw = smoothstep(-0.20, 0.06, z)
        jaw_flare = math.exp(-((z - 0.055) / 0.110) ** 2) * 0.064 * smoothstep(-0.20, -0.05, z)
        snout_taper = 1.0 - smoothstep(0.06, 0.50, z) * 0.45
        tip_round = math.sqrt(max(0.045, 1.0 - smoothstep(0.455, 0.522, z) ** 2.3))

        # Match occipital rear collar (z=-0.22) flush to body j[0] neck girth (rx=0.174, ry=0.156) -> zero step!
        collar_blend = smoothstep(-0.22, -0.08, z)
        half_w = (0.174 * (1.0 - collar_blend) + (0.172 * snout_taper + jaw_flare) * collar_blend) * tip_round
        top_h = (0.156 * (1.0 - collar_blend) + (0.148 * (1.0 - smoothstep(0.02, 0.50, z) * 0.35) + math.exp(-((z - 0.04) / 0.14) ** 2) * 0.024) * collar_blend) * tip_round
        jaw_split = smoothstep(-0.02, 0.08, z)
        bot_h = (0.132 * (1.0 - jaw_split) + 0.036 * jaw_split) * tip_round
        y_center = -smoothstep(0.08, 0.50, z) * 0.024
        pal_fade = tip_round * (1.0 - smoothstep(0.34, 0.455, z))

        ring = []
        # Note: ir in 0..n_rad inclusive -> ir==0 and ir==n_rad share exact XYZ but have v=0.0 and v=1.0!
        for ir in range(n_rad + 1):
            v = ir / n_rad
            ang = 0.0 if ir == n_rad else v * math.tau
            sa = math.sin(ang)
            ca = math.cos(ang)

            sq_x = math.copysign(abs(sa) ** 0.85, sa)
            if ca >= 0.0:
                y = y_center + (ca ** 0.83) * top_h
            else:
                lip_rim = smoothstep(0.42, 0.88, abs(sa))
                # Fade palate arch cleanly to 0 before snout tip so bottom palate NEVER pokes through nose dome!
                palate_arch = (1.0 - lip_rim) * jaw_split * pal_fade * 0.044
                palate_fold = (1.0 - lip_rim) * jaw_split * pal_fade * math.cos(abs(sa) * 14.0) * 0.0028
                y = y_center - (abs(ca) ** 0.78) * bot_h + palate_arch + palate_fold
            x = sq_x * half_w

            # 1. Subtle median frontal sulcus (groove between crown plates on top of skull, C1.jpg!)
            crown_m = smoothstep(0.65, 0.98, ca) * smoothstep(0.02, 0.16, z) * (1.0 - smoothstep(0.38, 0.49, z))
            y -= crown_m * math.exp(-((abs(sa) / 0.13) ** 2)) * 0.012

            # 2. Prominent hooded supraorbital brow ridge overhanging each eye socket (C1.jpg!)
            d_brow_z = (z - (eye_z + 0.004)) / 0.072
            brow_lat = math.exp(-((abs(sa) - 0.66) / 0.23) ** 2) * smoothstep(0.14, 0.74, ca)
            brow_bump = math.exp(-d_brow_z * d_brow_z) * brow_lat
            x += math.copysign(brow_bump * 0.025, sa)
            y += brow_bump * 0.025

            # 3. Deeper recessed orbital socket cavity + thick scaly circumorbital eyelid rim (C1.jpg!)
            d_eye = math.hypot((z - eye_z) / 0.044, (y - eye_y) / 0.040)
            if d_eye < 1.50 and abs(sa) > 0.44:
                lat_k = smoothstep(0.44, 0.76, abs(sa))
                sock = (1.0 - smoothstep(0.16, 1.02, d_eye)) * lat_k
                x -= math.copysign(sock * 0.040, sa)
                lid_ring = math.exp(-((d_eye - 1.04) / 0.15) ** 2) * lat_k
                x += math.copysign(lid_ring * 0.012, sa)
                y += lid_ring * (0.007 if y > eye_y else -0.004)

            # 4. Prominent muscular temporal/quadrate cheek ridges behind the eye (triangular boa silhouette!)
            cheek = math.exp(-((z - 0.085) / 0.095) ** 2) * math.exp(-((abs(sa) - 0.92) / 0.22) ** 2) * smoothstep(-0.35, 0.45, ca)
            x += math.copysign(cheek * 0.020, sa)

            # 5. Deep sculpted recessed dorsal-lateral nostrils near snout tip (C1.jpg!)
            d_nos = math.hypot((z - nos_z) / 0.020, (y - nos_y) / 0.016)
            if d_nos < 1.35 and abs(sa) > 0.24 and ca > 0.12:
                ns = 1.0 - smoothstep(0.20, 1.12, d_nos)
                x -= math.copysign(ns * 0.017, sa)
                y -= ns * 0.013
                nos_rim = math.exp(-((d_nos - 1.08) / 0.18) ** 2)
                x += math.copysign(nos_rim * 0.004, sa)
                y += nos_rim * 0.004

            # 6. Six deeply recessed upper labial thermoreceptor heat pits + stepped supralabial lip shields!
            if z > 0.22 and z < 0.485 and abs(sa) > 0.50 and ca < 0.40 and ca > -0.52:
                lip_y_band = math.exp(-((y - (y_center - 0.006)) / 0.021) ** 2)
                for pz in pit_zs:
                    dp = abs(z - pz) / 0.0125
                    if dp < 1.35:
                        pit = (1.0 - smoothstep(0.15, 1.10, dp)) * lip_y_band
                        x -= math.copysign(pit * 0.021, sa)
                scallop = (abs(math.sin((z - 0.258) * 90.0)) ** 0.55 - 0.42) * 0.0065 * lip_y_band
                x += math.copysign(scallop, sa)

            # 7. Rostral tongue notch at front center of upper lip (clamped safely below nose dome!)
            if z > 0.47 and abs(sa) < 0.22 and ca < 0.05:
                notch = (1.0 - smoothstep(0.0, 0.22, abs(sa))) * smoothstep(0.47, 0.505, z) * (1.0 - smoothstep(0.508, 0.520, z))
                y = min(y_center + top_h * 0.12, y + notch * 0.008)

            # 8. Subtle organic cranial plate undulation (fine bevels carried cleanly by baked head_nor.png!)
            if z > -0.04 and ca > -0.18:
                n_plate = noise(Vector((x * 22.0, z * 20.0, y * 22.0)))
                relief = n_plate * 0.0032 * (0.45 + 0.55 * smoothstep(0.0, 0.35, ca))
                x += math.copysign(relief * abs(sa), sa)
                y += relief * max(0.0, ca)

            if z < -0.17:
                tuck = smoothstep(-0.17, -0.22, z)
                x *= 1.0 - tuck * 0.012
                y = y_center + (y - y_center) * (1.0 - tuck * 0.012)

            vert = bm.verts.new(gltf_v(x, y, z))
            ring.append(vert)
            uv_meta.append((u, v, x, y, z, ca, sa))
        rings.append(ring)

    # Stitch side quads (no modulo wrap across seam -> 100% continuous UV.y [0..1]!)
    for iz in range(n_len - 1):
        rA, rB = rings[iz], rings[iz + 1]
        for ir in range(n_rad):
            bm.faces.new((rA[ir], rB[ir], rB[ir + 1], rA[ir + 1]))

    # Smooth closed blunt snout cap (matches outer ring cleanly -> zero snout tip crease!)
    last = rings[-1]
    tip_c = bm.verts.new(gltf_v(0.0, -0.022, 0.522))
    uv_meta.append((0.996, 0.5, 0.0, -0.022, 0.522, 0.0, 0.0))
    for ir in range(n_rad):
        bm.faces.new((last[ir], tip_c, last[ir + 1]))

    # Rear neck cap
    first = rings[0]
    rear_c = bm.verts.new(gltf_v(0.0, 0.0, -0.22))
    uv_meta.append((0.0, 0.5, 0.0, 0.0, -0.22, 0.0, 0.0))
    for ir in range(n_rad):
        bm.faces.new((first[ir + 1], rear_c, first[ir]))

    ensure_outward_normals(bm, gltf_v(0.0, 0.02, 0.15))
    mesh = bpy.data.meshes.new("UpperSkullMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

    # Write clean per-loop UVs: UV.x = arc meters from snout (0) to collar (0.74), UV.y = [0..1] around girth
    uv_layer = mesh.uv_layers.new(name="UVMap")
    n_loops = len(mesh.loops)
    v_idx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", v_idx)
    uvs = np.empty((n_loops, 2), dtype=np.float32)
    for li, vi in enumerate(v_idx):
        u_l, v_a = uv_meta[vi][0], uv_meta[vi][1]
        uvs[li, 0] = (1.0 - u_l) * 0.74
        uvs[li, 1] = v_a
    uv_layer.data.foreach_set("uv", uvs.ravel())

    obj = bpy.data.objects.new("UpperSkull", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(make_vc_material("TitanoboaHeadMat", rough=0.38, use_vc=True))

    # Ventral/lip mask (G): pale cream-olive lower neck underside
    # Inner mouth mucosa mask (B): driven directly by exact loft (ca, sa, z) so the ENTIRE upper palate
    # out to the tooth ridge is wet mucosa while outer supralabial lip edge (abs(sa) >= 0.87) stays 100% scaled!
    def upper_vent(vi, x, y, z, nx, ny, nz):
        return smoothstep(-0.02, -0.095, y) * (1.0 - smoothstep(0.02, 0.10, z))

    def upper_mucosa(vi, x, y, z, nx, ny, nz):
        _, _, _, _, mz, ca, sa = uv_meta[vi]
        if mz < 0.04 or mz > 0.49:
            return 0.0
        in_palate = smoothstep(-0.08, -0.28, ca)
        in_lip = 1.0 - smoothstep(0.75, 0.87, abs(sa))
        in_z = smoothstep(0.045, 0.095, mz) * (1.0 - smoothstep(0.445, 0.485, mz))
        return in_palate * in_lip * in_z

    bake_head_ao(obj, upper_vent, upper_mucosa)

    # Shape Keys: Basis, BrowTense, SnoutFlare
    obj.shape_key_add(name="Basis", from_mix=False)
    sk_brow = obj.shape_key_add(name="BrowTense", from_mix=False)
    sk_snout = obj.shape_key_add(name="SnoutFlare", from_mix=False)
    for vi, meta in enumerate(uv_meta):
        _, _, x, y, z, ca, sa = meta
        b_k = math.exp(-((z - 0.27) / 0.068) ** 2) * math.exp(-((abs(sa) - 0.66) / 0.24) ** 2) * smoothstep(0.15, 0.72, ca)
        sk_brow.data[vi].co = gltf_v(x + math.copysign(b_k * 0.009, sa), y - b_k * 0.016, z + b_k * 0.006)
        s_k = smoothstep(0.32, 0.48, z) * smoothstep(0.30, 0.95, abs(sa))
        sk_snout.data[vi].co = gltf_v(x + math.copysign(s_k * 0.011, sa), y + s_k * 0.006, z)

    return obj


def build_lower_jaw():
    """
    Independent articulated LowerJaw pivoted at exact quadrate hinge (0, -0.030, 0.035) in glTF space!
    Seam-duplicated UVs + sculpted raised glottis breathing tube on mouth floor + inner mucosa mask (COLOR_0.B)!
    """
    pivot_gltf = (0.0, -0.030, 0.035)
    bm = bmesh.new()
    n_len = 40
    n_rad = 40

    rings = []
    uv_meta = []
    for iz in range(n_len):
        u = iz / (n_len - 1)
        zr = -0.06 + u * 0.515
        zw = pivot_gltf[2] + zr

        taper = 1.0 - smoothstep(0.0, 0.46, zr) * 0.54
        tip_r = math.sqrt(max(0.04, 1.0 - smoothstep(0.38, 0.455, zr) ** 2.2))
        half_w = (0.168 * taper + math.exp(-((zr - 0.02) / 0.09) ** 2) * 0.032) * tip_r
        depth = (0.095 * (1.0 - smoothstep(0.0, 0.44, zr) * 0.52) + 0.022 * math.exp(-((zr + 0.01) / 0.09) ** 2)) * tip_r
        top_h = 0.018 * tip_r

        ring = []
        for ir in range(n_rad + 1):
            v = ir / n_rad
            ang = 0.0 if ir == n_rad else v * math.tau
            sa = math.sin(ang)
            ca = math.cos(ang)
            x = math.copysign(abs(sa) ** 0.87, sa) * half_w
            if ca >= 0.0:
                rim = smoothstep(0.54, 0.90, abs(sa))
                # Muscular tongue-sheath & glottis bump along midline floor of mouth!
                glottis = math.exp(-((zr - 0.16) / 0.075) ** 2) * math.exp(-((abs(sa) / 0.20) ** 2)) * 0.018
                y = top_h * (0.35 + 0.65 * rim) - (1.0 - rim) * 0.022 * smoothstep(0.04, 0.36, zr) + glottis
            else:
                # Subtle stepped chin/infralabial lip contour
                y = -(abs(ca) ** 0.80) * depth
            ring.append(bm.verts.new(gltf_v(x, y, zr)))
            uv_meta.append((u, v, x, y, zr, zw, ca, sa))
        rings.append(ring)

    for iz in range(n_len - 1):
        rA, rB = rings[iz], rings[iz + 1]
        for ir in range(n_rad):
            bm.faces.new((rA[ir], rB[ir], rB[ir + 1], rA[ir + 1]))

    tip_c = bm.verts.new(gltf_v(0.0, -0.012, 0.460))
    uv_meta.append((1.0, 0.5, 0.0, -0.012, 0.460, pivot_gltf[2] + 0.460, -1.0, 0.0))
    last = rings[-1]
    for ir in range(n_rad):
        bm.faces.new((last[ir], tip_c, last[ir + 1]))

    rear_c = bm.verts.new(gltf_v(0.0, -0.03, -0.06))
    uv_meta.append((0.0, 0.5, 0.0, -0.03, -0.06, pivot_gltf[2] - 0.06, -1.0, 0.0))
    first = rings[0]
    for ir in range(n_rad):
        bm.faces.new((first[ir + 1], rear_c, first[ir]))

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
        uvs[li, 1] = v_a
    uv_layer.data.foreach_set("uv", uvs.ravel())

    obj = bpy.data.objects.new("LowerJaw", mesh)
    obj.location = gltf_v(*pivot_gltf)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(make_vc_material("TitanoboaJawMat", rough=0.38, use_vc=True))

    # Ventral/chin cream mask (G): exterior chin & infralabials;
    # Mucosa mask (B): driven directly by exact loft (ca, sa, zr) so the ENTIRE recessed concave mouth floor,
    # inner tooth gums & glottis are wet dark mucosa with ZERO interior scales and ZERO pink peeking when closed!
    def jaw_vent(vi, x, y, z, nx, ny, nz):
        _, _, _, _, _, _, ca, sa = uv_meta[vi]
        return smoothstep(0.04, -0.22, ca)

    def jaw_mucosa(vi, x, y, z, nx, ny, nz):
        _, _, _, _, zr, _, ca, sa = uv_meta[vi]
        if zr < -0.01 or zr > 0.43:
            return 0.0
        on_floor = smoothstep(0.08, 0.28, ca)
        inside_lip = 1.0 - smoothstep(0.73, 0.86, abs(sa))
        in_z = smoothstep(-0.01, 0.04, zr) * (1.0 - smoothstep(0.385, 0.425, zr))
        return on_floor * inside_lip * in_z

    bake_head_ao(obj, jaw_vent, jaw_mucosa)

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


def build_buccal_web_and_saliva(pivot_gltf):
    """
    Elastic dark-plum cheek/jaw-corner mucosal webbing + delicate saliva strands connecting
    UpperSkull to LowerJaw! Driven via 'JawOpen' glTF Shape Key matching jaw rotation up to 0.78 rad.
    """
    px, py, pz = pivot_gltf
    max_gape = 0.78

    def rot_jaw_pt(gx, gy, gz, rad):
        # Rotate world glTF point around hinge (0, py, pz) by +rad around +X (jaw opening downward)
        dy = gy - py
        dz = gz - pz
        c, s = math.cos(rad), math.sin(rad)
        # In Three.js right-handed +X: y' = y*c - z*s, z' = y*s + z*c -> wait: positive rotation.x sends +Z downward (-Y)!
        ny = dy * c - dz * s
        nz = dy * s + dz * c
        return gx, py + ny, pz + nz

    # 1. Elastic Buccal Webbing (recessed deep inside rear jaw hinge, smooth concave scalloped anterior margin!)
    bm_w = bmesh.new()
    web_meta = []
    nz_s, ny_s = 12, 10
    for side in (-1.0, 1.0):
        grid = []
        for iz in range(nz_s):
            uz = iz / (nz_s - 1)  # 0 = deep rear hinge (z=0.04), 1 = recessed cheek attachment (z=0.19)
            z = 0.04 + uz * 0.15
            x_edge = side * (0.118 - uz * 0.028)
            y_top = -0.012 - uz * 0.006
            y_bot = -0.024 - uz * 0.004
            col = []
            for iy in range(ny_s):
                vy = iy / (ny_s - 1)
                inward = math.sin(vy * math.pi) * (0.018 + 0.014 * uz)
                x = x_edge - side * inward
                y = y_top * (1.0 - vy) + y_bot * vy
                col.append(bm_w.verts.new(gltf_v(x, y, z)))
                web_meta.append((side, uz, vy, (x_edge, y_top, z), (x_edge * 0.94, y_bot, z)))
            grid.append(col)
        for iz in range(nz_s - 1):
            for iy in range(ny_s - 1):
                v00, v10 = grid[iz][iy], grid[iz + 1][iy]
                v11, v01 = grid[iz + 1][iy + 1], grid[iz][iy + 1]
                if side > 0:
                    bm_w.faces.new((v00, v10, v11, v01))
                else:
                    bm_w.faces.new((v00, v01, v11, v10))

    bmesh.ops.recalc_face_normals(bm_w, faces=bm_w.faces)
    m_w = bpy.data.meshes.new("BuccalWebMesh")
    bm_w.to_mesh(m_w)
    bm_w.free()
    m_w.polygons.foreach_set("use_smooth", [True] * len(m_w.polygons))
    obj_w = bpy.data.objects.new("BuccalWeb", m_w)
    bpy.context.collection.objects.link(obj_w)
    obj_w.data.materials.append(make_vc_material("InnerMucosa", (0.10, 0.028, 0.034, 1.0), rough=0.10, use_vc=False))

    obj_w.shape_key_add(name="Basis", from_mix=False)
    sk_open = obj_w.shape_key_add(name="JawOpen", from_mix=False)
    for vi, (side, uz, vy, p_top, p_bot) in enumerate(web_meta):
        bx, by, bz = rot_jaw_pt(p_bot[0], p_bot[1], p_bot[2], max_gape)
        arch = math.sin(vy * math.pi)
        # Deep graceful concave curve pulling backward along front margin so webbing wraps naturally inside the mouth!
        x = p_top[0] * (1.0 - vy) + bx * vy - side * arch * (0.022 + uz * 0.020)
        y = p_top[1] * (1.0 - vy) + by * vy
        z = p_top[2] * (1.0 - vy) + bz * vy - arch * (0.016 + uz * 0.065)
        sk_open.data[vi].co = gltf_v(x, y, z)

    # 2. Translucent Saliva Strands stretching across the gaping maw!
    bm_s = bmesh.new()
    sal_meta = []  # (p_top, p_bot, vy, rad, ang)
    strands = [
        (0.068, -0.018, 0.25, 0.0022),
        (-0.064, -0.018, 0.27, 0.0020),
        (0.046, -0.020, 0.34, 0.0016),
        (-0.042, -0.020, 0.36, 0.0015),
    ]
    n_seg, n_cir = 10, 6
    for sx, sy, sz, srad in strands:
        rings = []
        for iseg in range(n_seg):
            vy = iseg / (n_seg - 1)
            # Pinched hourglass waist in center of saliva thread!
            waist = 0.32 + 0.68 * abs(2.0 * vy - 1.0) ** 1.4
            ring = []
            for ic in range(n_cir):
                a = (ic / n_cir) * math.tau
                r = srad * waist
                x = sx + math.cos(a) * r
                z = sz + math.sin(a) * r
                y = sy - vy * 0.006
                ring.append(bm_s.verts.new(gltf_v(x, y, z)))
                sal_meta.append(((sx, sy, sz), (sx * 0.94, sy - 0.008, sz - 0.01), vy, r, a))
            rings.append(ring)
        for iseg in range(n_seg - 1):
            for ic in range(n_cir):
                icn = (ic + 1) % n_cir
                bm_s.faces.new((rings[iseg][ic], rings[iseg + 1][ic], rings[iseg + 1][icn], rings[iseg][icn]))

    bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
    m_s = bpy.data.meshes.new("SalivaStrandsMesh")
    bm_s.to_mesh(m_s)
    bm_s.free()
    m_s.polygons.foreach_set("use_smooth", [True] * len(m_s.polygons))
    obj_s = bpy.data.objects.new("SalivaStrands", m_s)
    bpy.context.collection.objects.link(obj_s)
    obj_s.data.materials.append(make_vc_material("SalivaMat", (0.85, 0.88, 0.86, 0.35), rough=0.04, use_vc=False))

    obj_s.shape_key_add(name="Basis", from_mix=False)
    sk_sal = obj_s.shape_key_add(name="JawOpen", from_mix=False)
    for vi, (pt, pb, vy, r, a) in enumerate(sal_meta):
        bx, by, bz = rot_jaw_pt(pb[0], pb[1], pb[2], max_gape)
        cx = pt[0] * (1.0 - vy) + bx * vy
        cy = pt[1] * (1.0 - vy) + by * vy
        cz = pt[2] * (1.0 - vy) + bz * vy
        sk_sal.data[vi].co = gltf_v(cx + math.cos(a) * r, cy, cz + math.sin(a) * r)


def add_curved_tooth(bm, base_gltf, tip_dir_gltf, length, rad):
    rings = []
    segs = 5
    radial = 6
    b = Vector(base_gltf)
    d = Vector(tip_dir_gltf).normalized()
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


def build_teeth(lower_jaw):
    tooth_mat = make_vc_material("TeethIvory", (0.86, 0.82, 0.72, 1.0), rough=0.18, use_vc=False)

    bm_u = bmesh.new()
    for side in (-1.0, 1.0):
        for k in range(10):
            t = k / 9.0
            z = 0.13 + t * 0.30
            x = side * (0.096 - t * 0.052)
            y = -0.011 - t * 0.011
            flen = 0.019 + 0.015 * math.sin(t * math.pi * 0.85)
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
        for k in range(9):
            t = k / 8.0
            zr = 0.08 + t * 0.28
            x = side * (0.086 - t * 0.048)
            y = 0.004
            flen = 0.016 + 0.012 * math.sin(t * math.pi * 0.85)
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
    """
    Dual-layer hyper-real ophidian eyes deeply seated under the hooded supraorbital ridge (C1.jpg!):
      - EyeLeft / EyeRight: recessed inner iris globe (r = 0.0345)
      - CorneaLeft / CorneaRight: clear prolate domed ocular spectacle shell (r = 0.0362, slight outward bulge)
    """
    eye_mat = make_vc_material("AmberSlitEye", (0.72, 0.48, 0.12, 1.0), rough=0.06, use_vc=True)
    cornea_mat = make_vc_material("EyeCornea", (1.0, 1.0, 1.0, 0.2), rough=0.02, use_vc=False)

    for suffix, sx in (("Left", 1.0), ("Right", -1.0)):
        # 1. Recessed Iris Globe
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=18, radius=0.0345)
        mesh = bpy.data.meshes.new(f"Eye{suffix}Mesh")
        bm.to_mesh(mesh)
        bm.free()
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

        mesh.uv_layers.new(name="UVMap")
        col_attr = mesh.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")
        n_loops = len(mesh.loops)
        v_idx = np.empty(n_loops, dtype=np.int32)
        mesh.loops.foreach_get("vertex_index", v_idx)
        cos = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", cos)
        pts = cos.reshape((-1, 3))[v_idx]

        uvs = np.empty((n_loops, 2), dtype=np.float32)
        u_fwd = -pts[:, 1] * sx
        v_up = pts[:, 2]
        out_k = pts[:, 0] * sx
        uvs[:, 0] = 0.5 + (u_fwd / 0.0345) * 0.48
        uvs[:, 1] = 0.5 + (v_up / 0.0345) * 0.48
        mesh.uv_layers.active.data.foreach_set("uv", uvs.ravel())

        rgba = np.ones((n_loops, 4), dtype=np.float32)
        rgba[:, 0] = np.clip((out_k / 0.0345) * 0.5 + 0.5, 0.0, 1.0)
        rgba[:, 1] = rgba[:, 0]
        rgba[:, 2] = rgba[:, 0]
        col_attr.data.foreach_set("color", rgba.ravel())
        mesh.validate()

        obj = bpy.data.objects.new(f"Eye{suffix}", mesh)
        # Seated deeper under the scaly brow hood for realistic reptilian recess!
        obj.location = gltf_v(sx * 0.107, 0.052, 0.264)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(eye_mat)

        # 2. Outer Glossy Corneal Spectacle Dome (prolate slightly outward for real refractive bulge!)
        bm_c = bmesh.new()
        bmesh.ops.create_uvsphere(bm_c, u_segments=24, v_segments=16, radius=0.0362)
        for v in bm_c.verts:
            if v.co.x * sx > 0.0:
                v.co.x += sx * (v.co.x * sx / 0.0362) ** 2 * 0.0042
        m_c = bpy.data.meshes.new(f"Cornea{suffix}Mesh")
        bm_c.to_mesh(m_c)
        bm_c.free()
        m_c.polygons.foreach_set("use_smooth", [True] * len(m_c.polygons))
        obj_c = bpy.data.objects.new(f"Cornea{suffix}", m_c)
        obj_c.location = gltf_v(sx * 0.107, 0.052, 0.264)
        bpy.context.collection.objects.link(obj_c)
        obj_c.data.materials.append(cornea_mat)


def build_forked_tongue():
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

    stem_pts = [Vector((0.0, -0.004 * (i / 8.0), i / 8.0 * 0.19)) for i in range(9)]
    stem_r = [0.0095 * (1.0 - 0.35 * (i / 8.0)) for i in range(9)]
    sweep_tine(stem_pts, stem_r)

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
    obj.data.materials.append(make_vc_material("TongueMat", (0.07, 0.045, 0.055, 1.0), rough=0.12, use_vc=False))

    obj.shape_key_add(name="Basis", from_mix=False)
    sk = obj.shape_key_add(name="TongueCurl", from_mix=False)
    for vi, v in enumerate(mesh.vertices):
        zf = max(0.0, -v.co.y)
        curl = (zf / 0.28) ** 1.7
        sk.data[vi].co = Vector((v.co.x, v.co.y + curl * 0.012, v.co.z + curl * 0.055))
    return obj


def main():
    clear_scene()
    build_upper_skull()
    lower, pivot_gltf = build_lower_jaw()
    build_buccal_web_and_saliva(pivot_gltf)
    build_teeth(lower)
    build_eyes()
    build_forked_tongue()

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
