"""혼천의 장면(honcheonui.blend)을 앱용 데이터와 정지 그림으로 내보낸다.

blender -b tools/blender/honcheonui.blend -P tools/blender/export_honcheonui.py -- desk-app/web
"""
import base64, json, math, os, sys
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

OUT = globals().get('OUT') or sys.argv[sys.argv.index('--') + 1]
scene, objects = bpy.data.scenes['Honcheonui'], bpy.data.objects
STATIONS = [186 + 33.6 * i for i in range(6)]  # 앞쪽에 왼쪽부터 주문 순서대로
for i, angle in enumerate(map(math.radians, STATIONS)):
    for name in ('post', 'lens'):
        objects[name if i == 0 else f'{name}{i}'].location = (1.86 * math.cos(angle), 1.86 * math.sin(angle), -1.70)
bpy.context.view_layer.update()

RAYS = 40
k = np.arange(RAYS) + .5
phi, up, side = np.pi * (1 + 5 ** .5) * k, np.sqrt(1 - k / RAYS), np.sqrt(k / RAYS)
HEMISPHERE = [Vector(v) for v in np.stack([side * np.cos(phi), side * np.sin(phi), up], 1)]


def tree(items):
    points, faces = [], []
    for o in items:
        n = len(points)
        points += [o.matrix_world @ v.co for v in o.data.vertices]
        faces += [[n + i for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(points, faces)


def occlusion(point, normal, bvh, scale, reach):
    turn, hit = Vector((0, 0, 1)).rotation_difference(normal).to_matrix(), 0
    for ray in HEMISPHERE:
        found = bvh.ray_cast(point + normal * .004 * scale, turn @ ray, reach)
        if found[0] is not None:
            hit += 1 - min(1, found[3] / reach) * .5
    return 1 - hit / RAYS


buffer, parts = bytearray(), {}


def put(raw):
    while len(buffer) % 4:
        buffer.append(0)
    at = len(buffer)
    buffer.extend(raw)
    return at


def export(name, bvh=None, reach=1.1, scale=1, world=False):
    o = objects[name]
    mesh, matrix = o.data, o.matrix_world
    turn = matrix.to_3x3().inverted().transposed()
    mesh.calc_loop_triangles()
    known, points, normals, shade, index = {}, [], [], [], []
    for triangle in mesh.loop_triangles:
        for loop in triangle.loops:
            vertex, normal = mesh.loops[loop].vertex_index, mesh.corner_normals[loop].vector
            key = (vertex, *(round(c, 2) for c in normal))
            if key not in known:
                known[key] = len(points)
                at, facing = matrix @ mesh.vertices[vertex].co, (turn @ normal).normalized()
                points.append(tuple(at if world else mesh.vertices[vertex].co))
                normals.append(tuple(facing if world else normal))
                shade.append(occlusion(at, facing, bvh, scale, reach) if bvh else 1)
            index.append(known[key])
    points = np.array(points)
    low, size = points.min(0), np.ptp(points, 0)
    size[size == 0] = 1
    assert len(points) < 65536
    packed = np.concatenate([np.round(np.array(normals) * 127 + 128).clip(1, 255).astype('u1'),
                             np.round(np.array(shade) * 255).clip(0, 255).astype('u1')[:, None]], 1)
    parts[name] = {'v': len(points), 'n': len(index), 'min': [round(float(x), 5) for x in low], 'size': [round(float(x), 5) for x in size],
                   'p': put(np.round((points - low) / size * 65535).astype('<u2').tobytes()),
                   'a': put(packed.tobytes()), 'i': put(np.array(index, '<u2').tobytes())}


FIXED = ('base', 'pillars', 'horizon', 'meridian')
still = tree([objects[n] for n in FIXED] + [objects['post' if i == 0 else f'post{i}'] for i in range(6)])
for name in FIXED:
    export(name, still, world=True)
export('post', still)
export('sky', tree([objects['sky']]), .5)
export('sight', tree([objects['sight'], objects['shell']]), .5)
export('shell', tree([objects['shell']]), .25)
export('beadring', tree([objects['beadring']]), .08, .09)
for name in ('core', 'bead', 'lens'):
    export(name)

with open(os.path.join(OUT, 'machine-model.js'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('// tools/blender/export_honcheonui.py 가 만든 파일이다. 직접 고치지 않는다. 위치 u16, 법선·음영 u8, 색인 u16.\n'
            f'export const parts={json.dumps(parts, separators=(",", ":"))};\n'
            f'export const stationAngles={json.dumps([round(a, 1) for a in STATIONS])};\n'
            f"export const data='{base64.b64encode(bytes(buffer)).decode()}';\n")

scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = 720
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.filepath = os.path.join(OUT, 'machine-still.png')
bpy.ops.render.render(write_still=True, scene=scene.name)
print({name: (p['v'], p['n'] // 3) for name, p in parts.items()})
