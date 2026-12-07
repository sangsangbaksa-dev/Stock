"""Original south entrance in world coordinates. Art only: the app owns navigation."""

from math import hypot


ENTRY_X = .28
FRONT_Z = 4.73
STREET_Z = 6.34
FRONT_INSERT = 1.70
DOOR_HALF = .93
THRESHOLD_Y = .004
STREET_Y = -.061

# Compact original single-stroke lettering for the canopy. It remains geometry
# in Blender and the web, with no font asset, image request, or generated texture.
_GLYPHS = {
    "M": [[(0, 0), (0, 1), (.5, .48), (1, 1), (1, 0)]],
    "A": [[(0, 0), (.5, 1), (1, 0)], [(.23, .43), (.77, .43)]],
    "R": [[(0, 0), (0, 1), (.79, 1), (1, .78), (.79, .54), (0, .54)], [(.54, .54), (1, 0)]],
    "K": [[(0, 0), (0, 1)], [(1, 1), (0, .46), (1, 0)]],
    "E": [[(1, 1), (0, 1), (0, 0), (1, 0)], [(0, .52), (.79, .52)]],
    "T": [[(0, 1), (1, 1)], [(.5, 1), (.5, 0)]],
    "D": [[(0, 0), (0, 1), (.73, 1), (1, .77), (1, .23), (.73, 0), (0, 0)]],
    "S": [[(1, .87), (.78, 1), (.24, 1), (0, .77), (.22, .53), (.78, .47), (1, .23), (.77, 0), (.2, 0), (0, .14)]],
}


def south_front_spans(level, lo, hi):
    """Clip first-floor facade bands at the entrance cassette (other floors unchanged)."""
    if not lo < hi:
        return []
    if level != 1:
        return [(lo, hi)]
    west, east = ENTRY_X - FRONT_INSERT, ENTRY_X + FRONT_INSERT
    return [(a, b) for a, b in ((lo, min(hi, west)), (max(lo, east), hi)) if a < b]


def wordmark(face, text, x, y, z, width=.104, height=.156, *, stroke=.009):
    advance = 1.31 * width
    left = x - (width + advance * (len(text) - 1)) / 2
    for i, char in enumerate(text):
        for path in _GLYPHS.get(char, ()):
            for (ax, ay), (bx, by) in zip(path, path[1:]):
                x0, y0 = left + i * advance + ax * width, y + ay * height
                x1, y1 = left + i * advance + bx * width, y + by * height
                dx, dy = x1 - x0, y1 - y0
                half = stroke / hypot(dx, dy)
                u, v = -dy * half, dx * half
                face("Entrance / engraved wordmark", [
                    (x0 + u, y0 + v, z), (x0 - u, y0 - v, z),
                    (x1 - u, y1 - v, z), (x1 + u, y1 + v, z),
                ], "cream")


def build_entrance(level, *, slab, wall_rect, floor_rect, face, rod, oval, interior=False):
    """Build the first-floor portal once for cutaway, then add the walking-only infill.

    Pass the host studio's existing mesh primitives. Call the interior variant inside
    the exporter’s interior partition and split its facade using south_front_spans().
    Heights are shared with the exterior pavement so the clear approach has no step.
    """
    if level != 1:
        return
    x = ENTRY_X
    if interior:
        # The three-quarter view retains a clear cutaway: side lights and slender
        # bronze leaf frames are only present from the walking camera. Both leaves
        # stand open along Z, outside the 1.86 m clear central doorway.
        for side in (-1, 1):
            px = x + side * 1.245
            slab("Entrance / sidelight stone base", px, .004, FRONT_Z, .61, .34, .15, "lightstone")
            slab("Entrance / sidelight bronze bead", px, .34, FRONT_Z, .61, .034, .067, "bronze")
            # The former solid blue panel hid the lobby even in the street
            # close-up. Oil-rubbed edge fins and recessed glazing bands frame
            # a genuinely open eye-level light; no transparent depth sorting.
            for base_y,high in ((.374,.195),(2.135,.199)):
                wall_rect("Entrance / sidelight frit band",px,base_y,FRONT_Z+.014,.576,high,"glass")
            gl=px+side*.248
            wall_rect("Entrance / tinted edge light",gl,.569,FRONT_Z+.014,.054,1.565,"city_glass")
            for offset in (.160,.207):
                fin=px+side*offset
                face("Entrance / folded bronze sidelight reed",[(fin,.568,FRONT_Z+.012),
                    (fin,2.136,FRONT_Z+.012),(fin+side*.024,2.136,FRONT_Z+.052),
                    (fin+side*.024,.568,FRONT_Z+.052)],"bronze")
            for offset in (-.298, .298):
                slab("Entrance / sidelight glazing bar", px + offset, .33, FRONT_Z,
                     .027, 2.01, .075, "ink")
            hinge = x + side * (DOOR_HALF + .020)
            for zz in (4.77, 5.33):
                slab("Entrance / open leaf stile", hinge, .035, zz, .031, 2.25, .038, "bronze")
            for y in (.04, 2.25):
                slab("Entrance / open leaf rail", hinge, y, 5.05, .038, .036, .56, "bronze")
            # A thin tinted panel sits on edge when approached from straight ahead.
            slab("Entrance / open leaf glass", hinge, .083, 5.05, .014, 2.15, .53, "glass")
            side_x = hinge - side * .026
            rod("Entrance / bronze pull", (side_x, .98, 5.27), (side_x, 1.28, 5.27), .016, "bronze")
        slab("Entrance / clerestory glass", x, 2.34, FRONT_Z, 3.12, .16, .04, "glass")
        return

    # A low-grade, continuous centre approach. The top is a single sloped
    # surface, with closed fascia to read as an architectural forecourt in section.
    z0, z1 = 4.78, STREET_Z
    a, b = x - 1.00, x + 1.00
    def grade(z):
        return THRESHOLD_Y + (STREET_Y - THRESHOLD_Y) * (z - z0) / (z1 - z0)

    for left, right, material in ((a, b, "lightstone"), (a - .060, a, "bronze"), (b, b + .060, "bronze")):
        face("Entrance / sloped limestone", [(left, grade(z0), z0), (left, grade(z1), z1),
                                             (right, grade(z1), z1), (right, grade(z0), z0)], material)
    for edge in (a - .06, b + .06):
        q = [(edge, -.215, z0), (edge, -.215, z1), (edge, grade(z1), z1), (edge, grade(z0), z0)]
        face("Entrance / ramp fascia", q if edge < x else list(reversed(q)), "stone")
    slab("Entrance / flush saddle", x, -.065, FRONT_Z, 2.12, .069, .102, "slate")
    # The recessed mat follows the slope and does not compete with the door sign.
    for i in range(7):
        za = 4.86 + i * .038
        zb = za + .024
        face("Entrance / inset brush strip", [(x - .74, grade(za) + .001, za), (x - .74, grade(zb) + .001, zb),
                                              (x + .74, grade(zb) + .001, zb), (x + .74, grade(za) + .001, za)],
             "slate")
    # Continuous setback behind the canopy and quiet warm stone on both jambs.
    for side in (-1, 1):
        px = x + side * 1.595
        slab("Entrance / honed limestone jamb", px, -.01, 4.94, .23, 2.64, .44, "lightstone", .032)
        slab("Entrance / shadow reveal", px - side * .132, .11, 4.97, .04, 2.47, .38, "bronze")
        slab("Entrance / forecourt wing", x + side * 1.56, -.208, 5.57, .95, .147, 1.46, "stone", .08)
        slab("Entrance / forecourt kerb", x + side * 1.97, -.063, 5.67, .098, .035, 1.05, "bronze", .016)
        # Matching planters are to the side of the clear path, not barricades.
        oval("Entrance / terracotta planter", x + side * 1.68, -.060, 5.78,
             .43, .43, .43, "clay", 8)
        oval("Entrance / low clipped shrub", x + side * 1.68, .35, 5.78,
             .45, .23, .45, "sage", 8)
        wall_rect("Entrance / vertical warm guide", px, .96, 5.167, .045, .97, "lamp")
    slab("Entrance / concealed header", x, 2.44, 4.92, 3.18, .29, .31, "slate")
    slab("Entrance / deep oxidised bronze canopy", x, 2.66, 5.36, 3.54, .13, 1.42, "bronze", .075)
    slab("Entrance / canopy lacquer soffit", x, 2.62, 5.38, 3.34, .049, 1.30, "ink", .065)
    slab("Entrance / canopy folded fascia", x, 2.44, 6.04, 3.32, .22, .074, "ink", .04)
    # Recessed linear lights break up a shallow canopy of timber soffit
    # boards. Geometry remains entirely above the street-to-lobby route.
    for j in range(7):
        floor_rect("Entrance / recessed oak soffit",x+(j-3)*.438,2.615,5.40,.408,1.045,
                   "walnut" if j in (1,5) else "walnut2")
    for offset in (-.76,.76):
        floor_rect("Entrance / warm soffit reveal",x+offset,2.611,5.40,.023,.98,"lamp")
    wordmark(face, "MARKET DESK", x, 2.48, 6.079)
