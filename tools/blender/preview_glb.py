"""Quick workbench turntable of a glb (shape check). blender -b -P preview_glb.py -- in.glb out_prefix [jaw_rad]"""
import sys, math, bpy
from mathutils import Vector
argv = sys.argv[sys.argv.index("--") + 1:]
src, out = argv[0], argv[1]
jaw = float(argv[2]) if len(argv) > 2 else 0.0
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
for o in bpy.data.objects:
    if o.name in ("CrocLowerJaw",) and jaw:
        o.rotation_mode = 'XYZ'; o.rotation_euler.x -= jaw
sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.light = 'STUDIO'
sc.display.shading.color_type = 'SINGLE'
sc.display.shading.single_color = (0.55, 0.52, 0.45)
sc.display.shading.show_cavity = True
sc.display.shading.cavity_type = 'BOTH'
sc.render.resolution_x, sc.render.resolution_y = 900, 600
pts = [o.matrix_world @ Vector(c) for o in bpy.data.objects if o.type == 'MESH' for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
ctr = (lo + hi) / 2
size = (hi - lo).length
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 50
# Blender axes: glTF +Z (forward) = Blender -Y, glTF +X (left) = Blender +X, up = +Z
views = {"side": (1, -0.12, 0.18), "top": (0.02, -0.25, 1), "q34": (0.75, -0.9, 0.55), "front": (0.35, -1, 0.12)}
cam.data.lens = 60
for name, d in views.items():
    d = Vector(d).normalized()
    cam.location = ctr + d * size * 1.05
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f"{out}_{name}.png"
    bpy.ops.render.render(write_still=True)
