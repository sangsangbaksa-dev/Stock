"""Market Desk visual assets — Blender (bpy) render script.

Renders the hero "research desk" composition and seven section icons,
then converts them to WEBP with Pillow.

Usage (Blender as a Python module, `pip install bpy Pillow`):
    python3 render.py [hero|icons|all] [--out /path/to/public/assets] [--samples N]
    python3 render.py icons --only search,agents

Or with a Blender binary:
    blender -b -P render.py -- all --out /path/to/public/assets
"""
import math
import os
import sys
import time

import bpy
from mathutils import Vector

# ----------------------------------------------------------------- palette
BG = "#0a0c10"
SURF1 = "#12161e"
SURF2 = "#181d27"
MINT = "#6ee7c8"
VIOLET = "#a48bff"
UP = "#ff5f6d"     # Korean market: up = red
DOWN = "#4d8dff"   # Korean market: down = blue


def hex_lin(h, a=1.0):
    h = h.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, a)


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


# ----------------------------------------------------------------- scene
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.render.engine = "CYCLES"
    scn.cycles.device = "CPU"
    scn.cycles.use_denoising = True
    try:
        scn.cycles.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    scn.cycles.max_bounces = 8
    scn.cycles.transmission_bounces = 8
    scn.cycles.glossy_bounces = 4
    scn.cycles.diffuse_bounces = 2
    scn.cycles.sample_clamp_indirect = 4.0
    scn.view_settings.view_transform = os.environ.get("VT", "Standard")
    try:
        scn.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scn.render.image_settings.file_format = "PNG"
    scn.render.image_settings.color_mode = "RGBA"
    scn.render.film_transparent = True
    world = bpy.data.worlds.new("World")
    scn.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = hex_lin(BG)
    bg.inputs[1].default_value = 0.35
    return scn


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mat_principled(name, color, metallic=0.0, rough=0.3, transmission=0.0,
                   ior=1.45, emission=None, emission_strength=0.0,
                   coat=0.0, alpha=1.0, specular=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = hex_lin(color) if isinstance(color, str) else color
    p.inputs["Metallic"].default_value = metallic
    p.inputs["Roughness"].default_value = rough
    p.inputs["IOR"].default_value = ior
    p.inputs["Transmission Weight"].default_value = transmission
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Coat Roughness"].default_value = 0.05
    p.inputs["Alpha"].default_value = alpha
    if emission:
        p.inputs["Emission Color"].default_value = hex_lin(emission)
        p.inputs["Emission Strength"].default_value = emission_strength
    return m


def mat_emit(name, color, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs[0].default_value = hex_lin(color)
    em.inputs[1].default_value = strength
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def mat_glass(name, tint, rough=0.04, ior=1.45):
    """Tinted glass with a gentle frosted edge."""
    return mat_principled(name, tint, rough=rough, transmission=1.0, ior=ior,
                          coat=0.6)


def add_box(name, size, loc, mat, bevel=0.03, segments=4, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width = bevel
        b.segments = segments
        b.limit_method = "ANGLE"
    bpy.ops.object.shade_smooth()
    o.data.materials.append(mat)
    return o


def add_cyl(name, r, depth, loc, mat, rot=(0, 0, 0), verts=48, r2=None,
            bevel=0.0):
    if r2 is None:
        bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth,
                                            location=loc, rotation=rot,
                                            vertices=verts)
    else:
        bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=r2, depth=depth,
                                        location=loc, rotation=rot,
                                        vertices=verts)
    o = bpy.context.active_object
    o.name = name
    if bevel > 0:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width = bevel
        b.segments = 3
        b.limit_method = "ANGLE"
    bpy.ops.object.shade_smooth()
    o.data.materials.append(mat)
    return o


def add_sphere(name, r, loc, mat, seg=48):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc,
                                         segments=seg, ring_count=seg // 2)
    o = bpy.context.active_object
    o.name = name
    bpy.ops.object.shade_smooth()
    o.data.materials.append(mat)
    return o


def add_torus(name, R, r, loc, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r,
                                     location=loc, rotation=rot,
                                     major_segments=96, minor_segments=24)
    o = bpy.context.active_object
    o.name = name
    bpy.ops.object.shade_smooth()
    o.data.materials.append(mat)
    return o


def add_tube(name, points, radius, mat, smooth=True, resolution=24):
    """Bevelled curve through points (NURBS when smooth)."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = radius
    cu.bevel_resolution = 6
    cu.resolution_u = resolution
    cu.use_fill_caps = True
    if smooth:
        sp = cu.splines.new("NURBS")
        sp.points.add(len(points) - 1)
        for i, p in enumerate(points):
            sp.points[i].co = (*p, 1.0)
        sp.order_u = 4
        sp.use_endpoint_u = True
    else:
        sp = cu.splines.new("POLY")
        sp.points.add(len(points) - 1)
        for i, p in enumerate(points):
            sp.points[i].co = (*p, 1.0)
    o = bpy.data.objects.new(name, cu)
    link(o)
    o.data.materials.append(mat)
    return o


def add_area(name, loc, target, energy, color="#ffffff", size=2.0,
             shape="DISK"):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy = energy
    ld.color = hex_lin(color)[:3]
    ld.shape = shape
    ld.size = size
    if shape in ("RECTANGLE", "ELLIPSE"):
        ld.size_y = size
    o = bpy.data.objects.new(name, ld)
    o.location = loc
    link(o)
    d = Vector(target) - Vector(loc)
    o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return o


def add_camera(loc, target, lens=50, dof_dist=None, fstop=2.8, ortho=None):
    cd = bpy.data.cameras.new("Cam")
    cd.lens = lens
    if ortho:
        cd.type = "ORTHO"
        cd.ortho_scale = ortho
    if dof_dist:
        cd.dof.use_dof = True
        cd.dof.focus_distance = dof_dist
        cd.dof.aperture_fstop = fstop
    o = bpy.data.objects.new("Cam", cd)
    o.location = loc
    link(o)
    d = Vector(target) - Vector(loc)
    o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = o
    return o


def studio_lights(scale=1.0):
    """Shared lighting family: soft key, mint + violet rim lights."""
    add_area("Key", (3.5 * scale, -4.5 * scale, 5.0 * scale), (0, 0, 0.3),
             260 * scale * scale, "#f2f5ff", size=4 * scale)
    add_area("RimMint", (-4.5 * scale, 3.5 * scale, 2.5 * scale), (0, 0, 0.5),
             420 * scale * scale, MINT, size=2.5 * scale)
    add_area("RimViolet", (4.5 * scale, 4.0 * scale, 2.0 * scale), (0, 0, 0.5),
             380 * scale * scale, VIOLET, size=2.5 * scale)
    add_area("Fill", (-4 * scale, -3 * scale, 1.0 * scale), (0, 0, 0.4),
             60 * scale * scale, "#9fb4ff", size=4 * scale)


def render_to(path, w, h, samples):
    scn = bpy.context.scene
    scn.render.resolution_x = w
    scn.render.resolution_y = h
    scn.render.resolution_percentage = 100
    scn.cycles.samples = samples
    scn.render.filepath = path
    t = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"rendered {path} in {time.time() - t:.1f}s", flush=True)


# ----------------------------------------------------------------- hero
def build_hero():
    scn = reset_scene()
    import random
    rnd = random.Random(11)

    m_slab = mat_principled("slab", "#5a6a8a", rough=0.16, transmission=1.0,
                            ior=1.5, coat=1.0, emission=SURF2,
                            emission_strength=0.6)
    m_mono = mat_principled("mono", "#a48bff", rough=0.22, transmission=1.0,
                            ior=1.45, coat=1.0, emission="#1b1830",
                            emission_strength=1.0)
    m_up = mat_principled("up", UP, rough=0.2, coat=1.0, emission=UP,
                          emission_strength=0.35)
    m_down = mat_principled("down", DOWN, rough=0.2, coat=1.0,
                            emission=DOWN, emission_strength=0.35)
    m_wick_up = mat_emit("wick_up", UP, 1.6)
    m_wick_dn = mat_emit("wick_dn", DOWN, 1.6)
    m_mint = mat_emit("mint_line", MINT, 2.2)
    m_link = mat_emit("link", VIOLET, 1.4)
    m_node_m = mat_principled("node_mint", MINT, rough=0.1, coat=1.0,
                              emission=MINT, emission_strength=2.0)
    m_node_v = mat_principled("node_violet", VIOLET, rough=0.1, coat=1.0,
                              emission=VIOLET, emission_strength=2.0)
    m_node_g = mat_principled("node_glass", "#e6ecff", rough=0.05,
                              transmission=1.0, coat=1.0,
                              emission="#e6ecff", emission_strength=0.25)
    m_rail = mat_emit("rail", MINT, 1.5)
    m_pillar = mat_principled("pillar", "#3a4466", rough=0.3, metallic=0.5,
                              emission=VIOLET, emission_strength=0.25)
    m_rail_v = mat_emit("rail_v", VIOLET, 1.2)

    # floating glass slab (the desk)
    add_box("Slab", (7.0, 3.0, 0.2), (0, 0, 0), m_slab, bevel=0.09,
            segments=6)
    add_box("SlabEdge", (6.7, 0.025, 0.025), (0, -1.52, -0.02), m_rail,
            bevel=0)
    # tall glass monolith at the back-left
    mono = add_box("Monolith", (2.0, 0.22, 3.4), (-2.1, 1.0, 1.8), m_mono,
                   bevel=0.06, segments=6)
    mono.rotation_euler = (0, 0, math.radians(10))
    # thin violet edge on monolith
    # small glass tablet at the back right for layering
    tab = add_box("Tablet", (1.3, 0.12, 0.9), (2.6, 1.0, 0.62), m_mono,
                  bevel=0.04)
    tab.rotation_euler = (0, 0, math.radians(-14))

    # candlestick series: rises from left to right, mixed up/down
    n = 12
    x0, dx = -2.85, 0.52
    price = 0.35
    closes = []
    pattern = [1, -1, 1, 1, -1, 1, -1, 1, 1, -1, 1, 1]
    for i in range(n):
        if pattern[i] > 0:
            move = rnd.uniform(0.34, 0.5)
        else:
            move = -rnd.uniform(0.16, 0.26)
        o_ = price
        c_ = price + move
        price = c_
        lo = min(o_, c_) - rnd.uniform(0.06, 0.15)
        hi = max(o_, c_) + rnd.uniform(0.07, 0.18)
        up = c_ >= o_
        x = x0 + i * dx
        y = -0.1
        z_base = 0.25
        body_h = max(0.08, abs(c_ - o_))
        zc = z_base + (o_ + c_) / 2
        add_box(f"Body{i}", (0.3, 0.3, body_h), (x, y, zc),
                m_up if up else m_down, bevel=0.03, segments=3)
        add_cyl(f"Wick{i}", 0.016, hi - lo, (x, y, z_base + (lo + hi) / 2),
                m_wick_up if up else m_wick_dn, verts=16)
        closes.append(Vector((x, y, z_base + (o_ + c_) / 2)))
        # faint glass pillar from slab to candle low: grounding volume
        ph = z_base + lo - 0.13
        if ph > 0.05:
            add_box(f"Pillar{i}", (0.025, 0.025, ph), (x, y, 0.1 + ph / 2),
                    m_pillar, bevel=0.0)

    # glowing mint ribbon weaving through the series (smoothed trend)
    pts = [(-3.45, -0.5, 0.45)]
    for i, c in enumerate(closes):
        sm = c.z
        if 0 < i < n - 1:
            sm = (closes[i - 1].z + c.z + closes[i + 1].z) / 3
        pts.append((c.x, -0.1 + 0.42 * math.sin(i * 1.05 + 0.4), sm + 0.05))
    pts.append((closes[-1].x + 0.55, -0.2, closes[-1].z + 0.55))
    add_tube("Ribbon", pts, 0.026, m_mint)
    pts2 = [(x, y + 0.55, z - 0.35) for (x, y, z) in pts]
    add_tube("Ribbon2", pts2, 0.008, mat_emit("violet_line", VIOLET, 1.2))

    # agent nodes: a debating cluster floating above the end of the rise
    cx, cy, cz = 1.85, 0.2, 4.15
    nodes = [
        ((cx - 0.85, cy - 0.2, cz - 0.05), 0.17, m_node_m),
        ((cx + 0.05, cy - 0.5, cz + 0.55), 0.13, m_node_v),
        ((cx + 0.95, cy, cz + 0.1), 0.2, m_node_g),
        ((cx + 0.35, cy - 0.3, cz - 0.6), 0.12, m_node_v),
        ((cx - 0.2, cy + 0.3, cz - 0.4), 0.09, m_node_m),
    ]
    for i, (loc, r, m) in enumerate(nodes):
        add_sphere(f"Node{i}", r, loc, m)
    edges = [(0, 1), (1, 2), (2, 3), (3, 4), (4, 0), (0, 3), (1, 4)]
    for a, b in edges:
        pa, pb = Vector(nodes[a][0]), Vector(nodes[b][0])
        mid = (pa + pb) / 2 + Vector((0, -0.08, 0.08))
        add_tube(f"Edge{a}{b}", [tuple(pa), tuple(mid), tuple(pb)], 0.005,
                 m_link)
    last = closes[-1]
    pn = Vector(nodes[3][0])
    add_tube("Thread", [tuple(pn), tuple((pn + last) / 2 +
                                         Vector((0.25, -0.15, 0.1))),
                        tuple(last + Vector((0, 0, 0.42)))],
             0.004, mat_emit("thread", MINT, 1.0))

    # lighting: soft key + mint/violet rims
    add_area("Key", (6, -7, 8), (0, 0, 1), 900, "#eef2ff", size=6)
    add_area("RimMint", (-7, 5, 3.5), (0, 0, 1.0), 1400, MINT, size=4)
    add_area("RimViolet", (7, 6, 4), (1, 0, 1.5), 1900, VIOLET, size=4)
    add_area("Under", (0, -3, -4), (0, 0, 0), 300, "#6ea0ff", size=6)
    add_area("Top", (0, 1, 9), (0, 0, 0), 250, "#ffffff", size=10,
             shape="RECTANGLE")

    cam = Vector((1.6, -11.2, 3.6))
    tgt = Vector((0.05, 0.0, 1.95))
    add_camera(tuple(cam), tuple(tgt), lens=42,
               dof_dist=(cam - Vector((0.3, -0.1, 1.5))).length, fstop=2.0)
    return scn


# ----------------------------------------------------------------- icons
def icon_materials():
    return {
        "mint": mat_principled("i_mint", MINT, rough=0.15, coat=1.0,
                               emission=MINT, emission_strength=0.35),
        "violet": mat_principled("i_violet", VIOLET, rough=0.15, coat=1.0,
                                 emission=VIOLET, emission_strength=0.35),
        "up": mat_principled("i_up", UP, rough=0.18, coat=1.0, emission=UP,
                             emission_strength=0.35),
        "down": mat_principled("i_down", DOWN, rough=0.18, coat=1.0,
                               emission=DOWN, emission_strength=0.35),
        "surface": mat_principled("i_surf", "#2a3242", rough=0.25, coat=1.0,
                                  metallic=0.3),
        "surface2": mat_principled("i_surf2", "#343e52", rough=0.22,
                                   coat=1.0, metallic=0.3),
        "glass": mat_principled("i_glass", "#cfe9ff", rough=0.03,
                                transmission=1.0, ior=1.45, coat=1.0),
        "glass_mint": mat_principled("i_glass_mint", "#9ff3dc", rough=0.05,
                                     transmission=1.0, ior=1.45, coat=1.0),
        "glass_violet": mat_principled("i_glass_v", "#c8b8ff", rough=0.05,
                                       transmission=1.0, ior=1.45, coat=1.0),
        "metal": mat_principled("i_metal", "#c9d2e3", metallic=1.0,
                                rough=0.22),
        "glow_mint": mat_emit("i_glow_mint", MINT, 1.6),
        "glow_violet": mat_emit("i_glow_violet", VIOLET, 1.6),
        "lens": mat_principled("i_lens", "#9ff3dc", rough=0.04,
                               transmission=1.0, ior=1.3, coat=1.0,
                               emission=MINT, emission_strength=0.12),
    }


def icon_overview(M):
    hs = [0.7, 1.15, 1.7]
    mats = [M["down"], M["mint"], M["up"]]
    for i, (h, m) in enumerate(zip(hs, mats)):
        add_box(f"bar{i}", (0.5, 0.5, h), ((i - 1) * 0.68, 0, h / 2), m,
                bevel=0.08, segments=5)
    add_box("base", (2.3, 0.9, 0.12), (0, 0, -0.06), M["glass"], bevel=0.05)
    add_tube("trend", [(-0.95, -0.38, 0.95), (0, -0.38, 1.4),
                       (0.85, -0.38, 2.05)], 0.035, M["glow_mint"],
             smooth=False)


def icon_search(M):
    rot = (math.radians(90), 0, 0)
    add_torus("ring", 0.78, 0.13, (0, 0, 1.15), M["metal"], rot=rot)
    add_cyl("lens", 0.74, 0.1, (0, 0, 1.15), M["lens"], rot=rot)
    ang = math.radians(-45)
    L = 0.75
    cx = 0.78 + 0.1 + L / 2
    add_cyl("handle", 0.13, L,
            (cx * math.cos(ang), 0, 1.15 + cx * math.sin(ang)),
            M["violet"], rot=(0, math.radians(90) - ang, 0), bevel=0.04)
    add_cyl("collar", 0.17, 0.2,
            (0.95 * math.cos(ang), 0, 1.15 + 0.95 * math.sin(ang)),
            M["metal"], rot=(0, math.radians(90) - ang, 0), bevel=0.03)


def icon_records(M):
    mats = [M["surface"], M["surface2"], M["glass_violet"]]
    for i in range(3):
        z = i * 0.32
        add_box(f"card{i}", (1.9, 1.3, 0.16), (i * 0.06, -i * 0.05, z),
                mats[i], bevel=0.06, segments=4,
                rot=(0, 0, math.radians(-4 + i * 4)))
    top = 2 * 0.32 + 0.09
    for j, (w, m) in enumerate([(1.2, M["glow_mint"]), (0.9, M["glow_violet"]),
                                (1.4, M["glow_mint"])]):
        add_box(f"line{j}", (w, 0.08, 0.03),
                (0.12 - (1.4 - w) / 2 * 0.5, -0.1 + 0.32 - j * 0.3, top), m,
                bevel=0.01, rot=(0, 0, math.radians(4)))


def icon_research(M):
    # Erlenmeyer flask
    add_cyl("body", 0.95, 1.3, (0, 0, 0.65), M["glass"], r2=0.3, verts=64,
            bevel=0.08)
    add_cyl("neck", 0.28, 0.7, (0, 0, 1.6), M["glass"], verts=48)
    add_torus("lip", 0.3, 0.05, (0, 0, 1.95), M["glass"])
    add_cyl("liquid", 0.82, 0.62, (0, 0, 0.36), M["glow_mint"], r2=0.52,
            verts=64)
    for i, (x, z, r, m) in enumerate([(0.12, 2.25, 0.08, M["mint"]),
                                      (-0.1, 2.5, 0.06, M["violet"]),
                                      (0.06, 2.72, 0.045, M["mint"])]):
        add_sphere(f"bub{i}", r, (x, 0, z), m, seg=32)


def icon_agents(M):
    pts = [(-0.85, 0, 0.55), (0.85, 0, 0.55), (0, 0, 1.75)]
    mats = [M["mint"], M["down"], M["violet"]]
    for i, (p, m) in enumerate(zip(pts, mats)):
        add_sphere(f"s{i}", 0.42, p, m)
    for a, b in [(0, 1), (1, 2), (2, 0)]:
        pa, pb = Vector(pts[a]), Vector(pts[b])
        add_tube(f"l{a}{b}", [tuple(pa), tuple(pb)], 0.05, M["glass"],
                 smooth=False)
    add_sphere("core", 0.13, (0, 0, 0.95), M["glow_mint"])


def icon_office(M):
    add_box("tower", (1.1, 1.1, 2.0), (0, 0, 1.0), M["surface2"], bevel=0.07)
    add_box("wing", (0.8, 1.6, 1.1), (0.95, 0.15, 0.55), M["surface"],
            bevel=0.06)
    add_box("roof", (1.0, 1.0, 0.08), (0, 0, 2.04), M["glass_mint"],
            bevel=0.03)
    # windows on front (-Y) and left (-X) faces of the tower
    for r in range(4):
        for c in range(3):
            add_box(f"wf{r}{c}", (0.2, 0.04, 0.24),
                    (-0.33 + c * 0.33, -0.56, 0.45 + r * 0.42),
                    M["glow_mint"] if (r + c) % 3 else M["glow_violet"],
                    bevel=0.0)
            add_box(f"wl{r}{c}", (0.04, 0.2, 0.24),
                    (-0.56, -0.33 + c * 0.33, 0.45 + r * 0.42),
                    M["glow_mint"] if (r * 2 + c) % 4 else M["glow_violet"],
                    bevel=0.0)
    for r in range(2):
        for c in range(2):
            add_box(f"ww{r}{c}", (0.2, 0.04, 0.22),
                    (0.8 + c * 0.32, -0.66, 0.32 + r * 0.4),
                    M["glow_mint"], bevel=0.0)


def icon_guide(M):
    # compass lying on an open-book-like glass base
    add_cyl("case", 1.0, 0.22, (0, 0, 0.11), M["surface2"], verts=96,
            bevel=0.05)
    add_torus("rim", 1.0, 0.07, (0, 0, 0.22), M["metal"])
    add_cyl("face", 0.92, 0.05, (0, 0, 0.24), M["surface"], verts=96)
    # ticks
    for k in range(12):
        a = k * math.pi / 6
        L = 0.16 if k % 3 == 0 else 0.08
        add_box(f"tick{k}", (0.035, L, 0.02),
                (0.78 * math.sin(a), 0.78 * math.cos(a), 0.275),
                M["glow_mint"] if k % 3 == 0 else M["glow_violet"],
                bevel=0.0, rot=(0, 0, -a))
    rotz = math.radians(-35)
    for name, m, sgn in (("n", M["up"], 1), ("s", M["down"], -1)):
        o = add_cyl(f"needle_{name}", 0.16, 0.66, (0, 0, 0.31), m, r2=0.0,
                    verts=4)
        o.scale = (1, 0.4, 1)
        o.rotation_euler = (sgn * math.radians(-90), 0, 0)
        o.location = (0, sgn * 0.31, 0.31)
        # rotate around center
        o.rotation_mode = "XYZ"
        piv = Vector((0, sgn * 0.31, 0))
        piv.rotate(__import__("mathutils").Euler((0, 0, rotz)))
        o.location = (piv.x, piv.y, 0.31)
        o.rotation_euler = (sgn * math.radians(-90), 0, rotz)
    add_sphere("pin", 0.07, (0, 0, 0.33), M["metal"], seg=24)


ORTHO = {"overview": 2.9, "search": 3.0, "records": 2.9, "research": 2.8,
         "agents": 3.0, "office": 3.1, "guide": 2.55}

def icon_clawd(M):
    # 주황색 상자 몸통, 검은 눈 두 개, 양옆 돌기, 짧은 다리 네 개 (직접 모델링)
    body = mat_principled("clawd", "#ff6a1f", rough=0.45)
    eye = mat_principled("clawd_eye", "#111216", rough=0.2)
    add_box("body", (1.6, 1.05, 1.05), (0, 0, 0.95), body, bevel=0.06)
    for sx in (-1, 1):
        add_box(f"nub{sx}", (0.26, 0.42, 0.28), (sx * 0.93, 0, 0.98), body,
                bevel=0.04)
        add_box(f"eye{sx}", (0.13, 0.04, 0.3), (sx * 0.34, -0.53, 1.12), eye,
                bevel=0.01)
    for i, lx in enumerate((-0.58, -0.2, 0.2, 0.58)):
        add_box(f"leg{i}", (0.2, 0.2, 0.44), (lx, 0, 0.22), body, bevel=0.03)


ICONS = {
    "overview": (icon_overview, 0.85),
    "search": (icon_search, 1.1),
    "records": (icon_records, 0.35),
    "research": (icon_research, 0.95),
    "agents": (icon_agents, 1.1),
    "office": (icon_office, 1.0),
    "guide": (icon_guide, 0.15),
    "clawd": (icon_clawd, 0.8),
}


def build_icon(name):
    reset_scene()
    M = icon_materials()
    fn, cz = ICONS[name]
    fn(M)
    # brighter environment for reflections/refraction only; the film is
    # transparent so the camera never sees it
    bgn = bpy.context.scene.world.node_tree.nodes.get("Background")
    bgn.inputs[0].default_value = hex_lin("#2a3348")
    bgn.inputs[1].default_value = 0.8
    studio_lights(1.0)
    cam_loc = Vector((4.6, -6.4, 4.4)) * 0.9
    if name == "guide":
        cam_loc = Vector((2.2, -4.2, 5.4))
    add_camera(tuple(cam_loc), (0.15 if name == "office" else 0, 0, cz),
               lens=50, ortho=ORTHO.get(name, 3.0) * 1.4)


# ----------------------------------------------------------------- export
def png_to_webp_hero(png, out_big, out_small):
    from PIL import Image, ImageFilter
    im = Image.open(png).convert("RGBA")
    w, h = im.size
    bg = Image.new("RGBA", (w, h), hex_rgb(BG) + (255,))
    # soft ambient glow behind the desk
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    from PIL import ImageDraw
    d = ImageDraw.Draw(glow)
    for (cx, cy, r, col, a) in [(0.52, 0.48, 0.34, MINT, 34),
                                (0.68, 0.30, 0.26, VIOLET, 30)]:
        d.ellipse([w * (cx - r), h * (cy - r), w * (cx + r), h * (cy + r)],
                  fill=hex_rgb(col) + (a,))
    glow = glow.filter(ImageFilter.GaussianBlur(w * 0.09))
    bg = Image.alpha_composite(bg, glow)
    comp = Image.alpha_composite(bg, im)
    comp = add_bloom(comp, w * 0.012, 0.55)
    # radial vignette mask: edges are exactly BG
    mask = Image.new("L", (w, h), 0)
    md = ImageDraw.Draw(mask)
    md.ellipse([w * 0.02, h * 0.0, w * 0.98, h * 1.0], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(w * 0.07))
    flat = Image.new("RGBA", (w, h), hex_rgb(BG) + (255,))
    final = Image.composite(comp, flat, mask).convert("RGB")
    # force the outermost border to exact BG
    bd = ImageDraw.Draw(final)
    b = 6
    bd.rectangle([0, 0, w, b], fill=hex_rgb(BG))
    bd.rectangle([0, h - b, w, h], fill=hex_rgb(BG))
    bd.rectangle([0, 0, b, h], fill=hex_rgb(BG))
    bd.rectangle([w - b, 0, w, h], fill=hex_rgb(BG))
    os.makedirs(os.path.dirname(out_big), exist_ok=True)
    big = final.resize((1600, 1200), Image.LANCZOS)
    save_under(big, out_big, 250 * 1024, start_q=90)
    small = final.resize((800, 600), Image.LANCZOS)
    save_under(small, out_small, 85 * 1024, start_q=88)


def add_bloom(img, radius, amount, thresh=150):
    """Cheap glare: blur the bright parts and add them back (screen)."""
    from PIL import Image, ImageChops, ImageFilter
    rgb = img.convert("RGB")
    lum = rgb.convert("L").point(lambda v: 255 if v > thresh else
                                 int(255 * max(0, v - thresh + 60) / 60) if v > thresh - 60 else 0)
    bright = Image.composite(rgb, Image.new("RGB", rgb.size, (0, 0, 0)), lum)
    glow = bright.filter(ImageFilter.GaussianBlur(radius))
    glow2 = bright.filter(ImageFilter.GaussianBlur(radius * 3))
    glow = ImageChops.add(glow.point(lambda v: v * amount),
                          glow2.point(lambda v: v * amount * 0.6))
    out = ImageChops.screen(rgb, glow).convert("RGBA")
    out.putalpha(img.getchannel("A"))
    return out


def save_under(img, path, limit, start_q=80, lossless_alpha=False):
    q = start_q
    while True:
        kw = dict(quality=q, method=6)
        if img.mode == "RGBA":
            kw["alpha_quality"] = 90
        img.save(path, "WEBP", **kw)
        size = os.path.getsize(path)
        if size <= limit or q <= 40:
            print(f"saved {path} q={q} {size} bytes", flush=True)
            return
        q -= 4


def png_to_webp_icon(png, out):
    from PIL import Image
    im = Image.open(png).convert("RGBA")
    # auto-frame: crop to visible pixels, pad to a centred square with margin
    a = im.getchannel("A").point(lambda v: 255 if v > 6 else 0)
    l, t, r, b = a.getbbox()
    side = int(max(r - l, b - t) * 1.12)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(im.crop((l, t, r, b)), ((side - (r - l)) // 2,
                                     (side - (b - t)) // 2))
    im = sq.resize((192, 192), Image.LANCZOS)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    save_under(im, out, 19 * 1024, start_q=90)


# ----------------------------------------------------------------- main
def main():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else argv[1:]
    what = argv[0] if argv and not argv[0].startswith("--") else "all"
    out = "/home/user/Stock/public/assets"
    work = "/tmp/blender-work/out"
    samples = None
    only = None
    for i, a in enumerate(argv):
        if a == "--out":
            out = argv[i + 1]
        if a == "--work":
            work = argv[i + 1]
        if a == "--samples":
            samples = int(argv[i + 1])
        if a == "--only":
            only = argv[i + 1].split(",")
    os.makedirs(work, exist_ok=True)

    if what in ("hero", "all"):
        build_hero()
        png = os.path.join(work, "hero.png")
        render_to(png, int(os.environ.get("HW",1600)), int(os.environ.get("HH",1200)), samples or 96)
        png_to_webp_hero(png, os.path.join(out, "hero-desk.webp"),
                         os.path.join(out, "hero-desk-sm.webp"))
    if what in ("icons", "all"):
        for name in ICONS:
            if only and name not in only:
                continue
            build_icon(name)
            png = os.path.join(work, f"icon-{name}.png")
            render_to(png, 576, 576, samples or 96)
            png_to_webp_icon(png, os.path.join(out, "icons", f"{name}.webp"))


if __name__ == "__main__":
    main()
