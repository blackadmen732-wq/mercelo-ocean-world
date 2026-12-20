"""Bake palm shadows and ambient occlusion onto the beach in Blender Cycles (GPU).

Dev tool, not part of the site. Run on a GPU machine:
  blender -b -P bake_palm_shadows.py -- palm.glb xforms.json out.png

Builds the beach from the same height formula the site uses (beachHeightAt in
src/ocean/abyssalEngine.js), places palm.glb with the exact world matrices the site
uses (exported by dev/bake-export.js), and bakes into one RGB map over BAKE_REGION:
  R = sun shadow with the sun at 48 deg, az 215 (lagoon, reef from above)
  G = sun shadow with the sun at 48 deg, az 240 (shoreline, palm shade)
  B = ambient occlusion (sky light blocked by the palms and dunes)
1 = fully lit, 0 = fully shaded.
"""
import bpy, sys, json, math
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
PALM, XFORMS, OUT = argv[0], argv[1], argv[2]
RES_U, RES_V = 1024, 1632
REGION = dict(x0=10.0, z0=-78.0, w=64.0, d=102.0)  # must match src/world/bakeRegion.js
SUNS = [(48.0, 215.0), (48.0, 240.0)]  # the midday photo's sun is 48 deg up


def shore_x(z):
    dz = z + 24.0
    return 27.0 + 9.5 * math.sin((z + 18.0) * 0.024) + 0.0020 * dz * dz


def beach_h(x, z):
    s = x - shore_x(z)
    rip = math.sin(x * 0.16 + z * 0.12) * 0.14 + math.cos(x * 0.07 - z * 0.19) * 0.18
    if s >= 0.0:
        swash = min(s, 12.0) * 0.085
        dune_t = max(0.0, s - 10.0)
        dune = 4.2 * (1.0 - math.exp(-dune_t * 0.038))
        micro = (math.sin(x * 0.065 + z * 0.05) * 0.45 + math.cos(x * 0.04 - z * 0.085) * 0.35) * min(1.0, dune_t / 14.0)
        return swash + dune + micro + rip * 0.25
    sea = -s
    bar = sea * 0.082
    t = min(1.0, max(0.0, (sea - 34.0) / 90.0))
    t = t * t * (3.0 - 2.0 * t)
    return -(bar + t * 26.0) + rip * max(0.15, 1.0 - t * 0.8)


# three.js is Y-up, Blender is Z-up: (x, y, z)three -> (x, -z, y)blender
C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def to_b(x, y, z):
    return Vector((x, -z, y))


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
for kind in ('OPTIX', 'CUDA'):
    try:
        prefs.compute_device_type = kind
        prefs.get_devices()
        if any(d.type == kind for d in prefs.devices):
            break
    except Exception:
        pass
for d in prefs.devices:
    d.use = d.type != 'CPU'
scene.cycles.device = 'GPU'
print('DEVICE', prefs.compute_device_type, [d.name for d in prefs.devices if d.use])
scene.cycles.samples = 256
scene.world = bpy.data.worlds.new('w')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs[1].default_value = 1.0
scene.world.light_settings.distance = 6.0  # AO reach: about half a palm's height

# Terrain mesh with UVs laid out exactly like the site samples the map
nx, nz = 320, 510
x0, z0, w, d = REGION['x0'], REGION['z0'], REGION['w'], REGION['d']
verts, faces, uvs = [], [], []
for j in range(nz + 1):
    for i in range(nx + 1):
        x = x0 + w * i / nx
        z = z0 + d * j / nz
        verts.append(to_b(x, beach_h(x, z), z))
for j in range(nz):
    for i in range(nx):
        a = j * (nx + 1) + i
        faces.append((a, a + nx + 1, a + nx + 2, a + 1))  # counter-clockwise from above: normals face the sky
mesh = bpy.data.meshes.new('terrain')
mesh.from_pydata(verts, [], faces)
uvl = mesh.uv_layers.new(name='uv')
for poly in mesh.polygons:
    for li in poly.loop_indices:
        v = mesh.vertices[mesh.loops[li].vertex_index].co
        x, z = v.x, -v.y
        uvl.data[li].uv = ((x - x0) / w, (z - z0) / d)
for p in mesh.polygons:
    p.use_smooth = True
terrain = bpy.data.objects.new('terrain', mesh)
scene.collection.objects.link(terrain)
mat = bpy.data.materials.new('sand')
mat.use_nodes = True
terrain.data.materials.append(mat)
img = bpy.data.images.new('bake', RES_U, RES_V, float_buffer=True)
tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
tex.image = img
mat.node_tree.nodes.active = tex

# Palms, placed with the site's own matrices
xforms = json.load(open(XFORMS))
palm_objs = []
bpy.ops.import_scene.gltf(filepath=PALM)
roots = [o for o in bpy.context.selected_objects if o.parent is None]
proto = bpy.data.collections.new('palm_proto')
for o in bpy.context.selected_objects:
    for c in o.users_collection:
        c.objects.unlink(o)
    proto.objects.link(o)
for k, m in enumerate(xforms):
    M = Matrix([m[0:4], m[4:8], m[8:12], m[12:16]]).transposed()  # three.js is column-major
    # the importer already applied C to the model, so its world placement is C * M * C^-1
    W = C @ M @ C.inverted()
    for o in proto.objects:
        c = o.copy()  # real objects sharing the mesh data (collection instances were not seen by the bake)
        c.parent = None
        c.matrix_world = W @ o.matrix_world
        scene.collection.objects.link(c)
        palm_objs.append(c)
print('PALMS', len(xforms), 'roots', len(roots))

bpy.context.view_layer.objects.active = terrain
for o in scene.objects:
    o.select_set(False)
terrain.select_set(True)
scene.render.bake.margin = 4
planes = []

sun_obj = None
for elev, az in SUNS:
    if sun_obj:
        bpy.data.objects.remove(sun_obj)
    sd = bpy.data.lights.new('sun', 'SUN')
    sd.energy = 4.0
    sd.angle = math.radians(0.6)  # the real sun's size, for true soft shadow edges
    sun_obj = bpy.data.objects.new('sun', sd)
    scene.collection.objects.link(sun_obj)
    e, a = math.radians(elev), math.radians(az)
    to_sun = to_b(math.cos(e) * math.cos(a), math.sin(e), math.cos(e) * math.sin(a)).normalized()
    sun_obj.rotation_euler = (-to_sun).to_track_quat('-Z', 'Y').to_euler()
    # Direct sunlight on the sand with the palms, divided by the same without them:
    # 1 where nothing blocks the sun, down to 0 in full palm shadow
    scene.cycles.samples = 64
    bake = scene.render.bake
    bake.use_pass_direct, bake.use_pass_indirect, bake.use_pass_color = True, False, False
    scene.world.node_tree.nodes['Background'].inputs[1].default_value = 0.0  # sun only
    lit = []
    for hide in (False, True):
        for o in palm_objs:
            o.hide_render = hide
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT'})
        buf = np.empty(RES_U * RES_V * 4, np.float32); img.pixels.foreach_get(buf)
        lit.append(buf[0::4].copy())
    for o in palm_objs:
        o.hide_render = False
    planes.append(np.where(lit[1] > 1e-4, lit[0] / np.maximum(lit[1], 1e-4), 1.0))
    print('BAKED SHADOW', elev, az, float(planes[-1].min()), float(planes[-1].mean()), 'ref mean', float(lit[1].mean()))

scene.world.node_tree.nodes['Background'].inputs[1].default_value = 1.0
scene.cycles.samples = 256
bpy.ops.object.bake(type='AO')
buf = np.empty(RES_U * RES_V * 4, np.float32); img.pixels.foreach_get(buf)
planes.append(buf[0::4].copy())
print('BAKED AO', float(planes[-1].min()), float(planes[-1].mean()))

out = bpy.data.images.new('out', RES_U, RES_V)
px = np.ones((RES_U * RES_V, 4), np.float32)
for c in range(3):
    px[:, c] = np.clip(planes[c], 0, 1)
out.pixels.foreach_set(px.ravel())
out.filepath_raw = OUT
out.file_format = 'PNG'
out.save()
print('SAVED', OUT)
