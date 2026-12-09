"""Market Desk — 가운데서 도는 Claude 엔진을 Blender(bpy)로 렌더해 회전 스프라이트로 만든다.

점으로 이루어진 주황 구, 안쪽에서 빛나는 코어, 여덟 갈래 꽃잎, 기울어진 궤도 고리 세 개.
배경은 투명이라 엔진 화면(public/upgrade.html)의 캔버스 위에 그대로 얹는다.

Usage (`pip install bpy Pillow`):
    python3 tools/blender/render_engine.py [--out public/assets] [--frames 24] [--size 320] [--samples 24]
결과: engine-sprite.webp (가로 6칸 격자, 프레임 순서는 왼쪽→오른쪽, 위→아래)
"""
import argparse
import math
import os
import sys
import tempfile

import bpy

ORANGE = "#e4572a"
EMBER = "#f0824f"
INK = "#22211f"
GLOW = "#ffb48f"


def lin(h, a=1.0):
    h = h.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, a)


def material(name, color, *, emit=0.0, rough=0.35, metal=0.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(color)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if coat:
        b.inputs["Coat Weight"].default_value = coat
    if emit:
        b.inputs["Emission Color"].default_value = lin(color)
        b.inputs["Emission Strength"].default_value = emit
    return m


def reset(size, samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = samples
    s.cycles.use_denoising = True
    s.cycles.max_bounces = 4
    s.render.film_transparent = True
    s.render.resolution_x = s.render.resolution_y = size
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.view_settings.view_transform = "Standard"
    w = bpy.data.worlds.new("w")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = lin("#efede9")
    w.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.55
    s.world = w
    return s


def build():
    root = bpy.data.objects.new("engine", None)
    bpy.context.collection.objects.link(root)
    shell = bpy.data.objects.new("shell", None)
    bpy.context.collection.objects.link(shell)
    shell.parent = root

    hot = material("hot", ORANGE, emit=0.12, rough=0.3, coat=0.6)
    ember = material("ember", EMBER, emit=0.3, rough=0.4)
    ink = material("ink", INK, rough=0.25, coat=0.8)
    core = material("core", GLOW, emit=6.0)
    petal = material("petal", ORANGE, emit=0.6, rough=0.3)
    ring = material("ring", ORANGE, rough=0.22, metal=0.6)

    # 점 구: 피보나치 분포. 메시 하나를 인스턴스로 공유해 가볍게 만든다.
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1)
    proto = bpy.context.object
    proto.name = "dot"
    bpy.ops.object.shade_smooth()
    mesh = proto.data
    bpy.data.objects.remove(proto)
    n, R = 520, 1.0
    for i in range(n):
        y = 1 - 2 * (i + 0.5) / n
        r = math.sqrt(1 - y * y)
        a = i * 2.399963
        o = bpy.data.objects.new(f"d{i}", mesh)
        o.data = mesh
        bpy.context.collection.objects.link(o)
        o.parent = shell
        o.location = (math.cos(a) * r * R, math.sin(a) * r * R, y * R)
        k = (i * 7919) % 100
        s = 0.022 + (k % 13) / 13 * 0.03
        o.scale = (s, s, s)
        mat = ink if k < 24 else ember if k < 40 else hot
        o.active_material = mat
        o.material_slots[0].link = "OBJECT"
        o.material_slots[0].material = mat

    # 빛나는 코어와 여덟 갈래 꽃잎
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.34, segments=48, ring_count=24)
    c = bpy.context.object
    c.parent = root
    c.active_material = core
    bpy.ops.object.shade_smooth()
    star = bpy.data.objects.new("star", None)
    bpy.context.collection.objects.link(star)
    star.parent = root
    for k in range(8):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=32, ring_count=16)
        p = bpy.context.object
        bpy.ops.object.shade_smooth()
        L = 0.62 if k % 2 == 0 else 0.48
        p.scale = (0.07, L / 2, 0.05)
        ang = k * math.pi / 4
        p.rotation_euler = (math.pi / 2, 0, 0)
        p.location = (0, 0, 0)
        p.parent = star
        # 꽃잎을 중심에서 바깥으로: 화면을 향한 평면(XZ)에 배치
        p.rotation_euler = (0, ang, 0)
        p.location = (math.sin(ang) * L / 2, -0.38, math.cos(ang) * L / 2)
        p.scale = (0.075, 0.05, L / 2)
        p.active_material = petal

    # 궤도 고리 세 개
    rings = []
    for k, (tilt, rad) in enumerate([(0.35, 1.45), (-0.55, 1.72), (1.1, 2.02)]):
        bpy.ops.mesh.primitive_torus_add(major_radius=rad, minor_radius=0.012 + k * 0.003, major_segments=160, minor_segments=10)
        t = bpy.context.object
        bpy.ops.object.shade_smooth()
        t.active_material = ring
        holder = bpy.data.objects.new(f"ring{k}", None)
        bpy.context.collection.objects.link(holder)
        holder.parent = root
        holder.rotation_euler = (math.pi / 2 + tilt, 0, 0)
        t.parent = holder
        for j in range(10):
            a = j / 10 * math.tau
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.04 if j % 3 else 0.065, location=(math.cos(a) * rad, math.sin(a) * rad, 0))
            bead = bpy.context.object
            bpy.ops.object.shade_smooth()
            bead.active_material = hot
            bead.parent = t
        rings.append(t)
    return root, shell, star, rings


def scene_rig():
    cam = bpy.data.cameras.new("cam")
    cam.lens = 70
    co = bpy.data.objects.new("cam", cam)
    bpy.context.collection.objects.link(co)
    co.location = (0, -9.2, 1.4)
    co.rotation_euler = (math.radians(81), 0, 0)
    bpy.context.scene.camera = co
    for name, loc, power, size in [("key", (-4, -5, 6), 900, 4), ("rim", (5, 4, 3), 500, 3), ("fill", (4, -6, -2), 180, 5)]:
        l = bpy.data.lights.new(name, "AREA")
        l.energy = power
        l.size = size
        o = bpy.data.objects.new(name, l)
        bpy.context.collection.objects.link(o)
        o.location = loc
        o.rotation_euler = (0, 0, 0)
        d = o.location
        o.rotation_euler = (math.atan2(math.hypot(d.x, d.y), d.z), 0, math.atan2(d.x, -d.y) + math.pi)
    glow = bpy.data.lights.new("inner", "POINT")
    glow.energy = 60
    glow.color = lin(GLOW)[:3]
    g = bpy.data.objects.new("inner", glow)
    bpy.context.collection.objects.link(g)


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets"))
    ap.add_argument("--frames", type=int, default=24)
    ap.add_argument("--size", type=int, default=320)
    ap.add_argument("--samples", type=int, default=24)
    ap.add_argument("--cols", type=int, default=6)
    a = ap.parse_args(argv)
    from PIL import Image

    s = reset(a.size, a.samples)
    root, shell, star, rings = build()
    scene_rig()
    tmp = tempfile.mkdtemp(prefix="engine-")
    paths = []
    for f in range(a.frames):
        u = f / a.frames
        # 한 바퀴를 돌면 처음과 이어지도록 모든 회전을 정수 배로 맞춘다
        shell.rotation_euler = (0, 0, u * math.tau)
        star.rotation_euler = (0, u * math.tau / 4, 0)  # 꽃잎은 8갈래라 1/4바퀴면 같은 모양
        for k, r in enumerate(rings):
            r.rotation_euler = (0, 0, (1 if k % 2 else -1) * u * math.tau)
        p = os.path.join(tmp, f"f{f:02d}.png")
        s.render.filepath = p
        bpy.ops.render.render(write_still=True)
        paths.append(p)
        print(f"frame {f + 1}/{a.frames}", flush=True)
    rows = math.ceil(a.frames / a.cols)
    sheet = Image.new("RGBA", (a.cols * a.size, rows * a.size), (0, 0, 0, 0))
    for i, p in enumerate(paths):
        sheet.paste(Image.open(p).convert("RGBA"), ((i % a.cols) * a.size, (i // a.cols) * a.size))
    os.makedirs(a.out, exist_ok=True)
    out = os.path.join(a.out, "engine-sprite.webp")
    sheet.save(out, "WEBP", quality=80, method=6)
    sheet.crop((0, 0, a.size, a.size)).save(os.path.join(tmp, "preview.png"))
    print(out, os.path.getsize(out), "bytes ·", tmp)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    main(argv)
