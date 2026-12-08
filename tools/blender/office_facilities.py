"""Three fitted consoles, authored as editable native meshes in each storey.

Front is +Z. The abstract engraved graphics identify the facility even in an
offline tour; they are signage, not representations of live agent/model data.
"""

import math


def build_console(level, *, slab, wall_rect, face, floor_rect):
    x, z = 2.85, 3.12
    accent = ("green", "blue", "burgundy")[level-1]
    name = ("Atlas", "Observatory", "Terminal")[level-1] + " console / "
    slab(name+"shadow plinth", x, .025, z, .94, .08, .32, "ink")
    slab(name+"pedestal", x, .105, z, .72, .975, .27, "walnut")
    wall_rect(name+"veneer inset", x, .16, 3.259, .57, .86, "walnut2")
    wall_rect(name+"brass seam", x-.247, .16, 3.262, .017, .86, "bronze")
    slab(name+"folded frame", x, 1.08, z, 1.12, .89, .36, "ink", .042)
    wall_rect(name+"enamel fascia", x, 1.091, 3.302, 1.008, .090, accent)
    wall_rect(name+"reading surface", x, 1.20, 3.305, 1.0, .72, "lcd")
    for i in range(level):
        wall_rect(name+"floor stud", x+.405-i*.049, 1.121, 3.305, .024, .027, "bronze")
    floor_rect(name+"flush brass threshold", x, .022, 3.48, .38, .022,"bronze")

    def tile(tag, u, v, w, h, material="cream", depth=3.313):
        wall_rect(name+tag, x+u, v, depth, w, h, material)

    def stroke(tag, p, q, width, material, depth=3.314):
        dx, dy = q[0]-p[0], q[1]-p[1]
        scale = width/(2*math.hypot(dx, dy))
        nx, ny=-dy*scale, dx*scale
        face(name+tag, [(x+p[0]-nx,p[1]-ny,depth),(x+q[0]-nx,q[1]-ny,depth),
                        (x+q[0]+nx,q[1]+ny,depth),(x+p[0]+nx,p[1]+ny,depth)], material)

    tile("title rule", -.275, 1.851, .305, .018, "paper")
    tile("title point", .394, 1.85, .047, .021, "bronze")
    if level == 1:
        # Architectural plan: three bays around a common corridor. Gaps in the
        # partition walls represent doors; brass marks the observer's position.
        tile("plan north wall",0,1.765,.774,.019,"glass")
        tile("plan south wall west",-.219,1.299,.336,.019,"glass")
        tile("plan south wall east",.224,1.299,.326,.019,"glass")
        for u in (-.378,.378):
            tile("plan end wall",u,1.317,.017,.451,"glass")
        for u in (-.115,.141):
            tile("plan bay",u,1.578,.015,.187,"aqua")
        tile("plan west door",-.29,1.56,.17,.016,"aqua")
        tile("plan east door",.289,1.56,.17,.016,"aqua")
        tile("plan reception",-.23,1.362,.143,.047,"sage")
        tile("plan desk",.249,1.647,.114,.040,"sage")
        stroke("locator",(-.028,1.39),(0,1.431),.018,"bronze")
        stroke("locator",(0,1.431),(.028,1.39),.018,"bronze")
    elif level == 2:
        # Inclined ephemeris loops rather than a graph or simulated readings.
        for k,(rx,ry,tilt,mat) in enumerate(((.324,.119,.43,"aqua"),(.234,.087,-.62,"bronze"))):
            polygon=[]
            for j in range(13):
                a=j*math.tau/12; u,v=rx*math.cos(a),ry*math.sin(a)
                polygon.append((u*math.cos(tilt)-v*math.sin(tilt),
                                1.544+u*math.sin(tilt)+v*math.cos(tilt)))
            for p,q in zip(polygon,polygon[1:]):
                stroke("orbital band",p,q,.014,mat,3.312+.003*k)
        tile("centre beacon",0,1.515,.054,.054,"paper",3.318)
    else:
        # Three lanes, resembling stacked terminals. Marks are abstract,
        # intentionally not numeric prices, trades or supposed agent activity.
        for row,spans in enumerate(((.168,.108,.183),(.250,.115),(.100,.188,.092))):
            y=1.695-row*.138
            tile("channel",-.279,y-.03,.265,.004,"aqua")
            stroke("prompt",(-.386,y+.044),(-.358,y+.026),.012,"bronze")
            stroke("prompt",(-.358,y+.026),(-.386,y+.007),.012,"bronze")
            pos=-.292
            for j,w in enumerate(spans):
                tile("input trace",pos+w*.5,y+.013,w,.024,"paper" if not j else "sage")
                pos+=w+.033
