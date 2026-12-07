"""Original Market Desk streetscape: a real, compact three-dimensional district.

The building faces south (+Z); the canal is west (−X). All coordinates are
metres. Exterior context is part of the walk-only export, not the cutaway; it
never substitutes for window glass or an opening. No external models or images.
"""

RISE = 3.12
CITY_PALETTE = {
    "city_road": "#747B78", "city_paving": "#C5BFB0", "city_planting": "#788D75",
    "city_canal": "#789EA2", "city_tree": "#637E6F", "city_leaf": "#93A48F",
    "city_shadow": "#71878B", "city_glass": "#91A9AD", "city_concrete": "#B4B8A9",
    "city_terra": "#AE9582", "city_haze": "#B5C1BE", "city_sky": "#CCD9DB",
    "city_cloud": "#E1E5DF", "city_paint": "#E8D8B3", "city_sky_shaded": "#DFEDF0",
}

# Tagged solids rather than painted skyline strips. Adjacent buildings have
# room between them for sidewall parallax from the gallery; their height is
# absolute, so one line of trees looks lower as occupants move upstairs.
SOUTH = (
    ("Quay House", -6.40, 10.81, 2.71, 1.95, 3.80, "city_concrete", .0),
    ("Pier 06 offices", -3.55, 12.53, 2.31, 2.63, 6.38, "city_glass", .65),
    ("Station Annex", -.59, 11.42, 2.59, 2.63, 2.52, "city_terra", .0),
    ("Tidal Exchange", 2.97, 13.11, 2.58, 2.84, 7.33, "city_shadow", 1.0),
    ("Pavilion Hotel", 6.39, 10.80, 2.50, 2.13, 4.29, "city_concrete", .0),
    ("Civic Archive", 9.45, 13.17, 2.15, 2.25, 5.44, "city_glass", .0),
    ("Eastline offices", 12.48, 13.00, 2.67, 2.50, 6.81, "city_haze", .0),
)
WEST = (
    ("Well House", -12.34, -.22, 2.03, 2.35, 5.17, "city_terra", .0),
    ("Canal Library", -12.19, 3.21, 2.35, 2.56, 2.94, "city_concrete", .0),
    ("Watch Tower", -14.38, -4.91, 1.96, 2.08, 7.07, "city_glass", .60),
)
NORTH = (
    ("North studios", -5.74, -10.38, 2.74, 2.5, 4.93, "city_concrete", .0),
    ("Daybreak House", 3.81, -12.02, 2.4, 2.68, 7.18, "city_haze", .68),
)


def build_city(level, *, slab, face, **_):
    """Author the first-person exterior for one addressed Blender floor.

    Only one floor is visible during normal walking. During a multi-storey
    trip multiple exterior collections can overlap; a 7 mm outward offset
    distinguishes the otherwise coincident static surfaces without changing
    their design or floor-to-floor scale. Keep positions inside ±16 m X/Z
    and ±8 m local Y, to match the public geometry envelope.
    """
    if level not in (1, 2, 3):
        raise ValueError("Expected Market Desk level 1, 2, or 3")
    dy = (level-1)*RISE
    gap = (level-1)*.007
    base_gap = (level-1)*.008

    def outside(v):
        return v + (gap if v>0 else -gap if v<0 else 0)

    def city_object(ob, view):
        # 'both' pieces can go in the street-level exterior pass, while
        # 'walk-only' remains behind the first-person window apertures.
        if ob is not None:
            ob["marketdesk_city"] = view
        return ob

    def box(name, x, y, z, w, h, d, mat, bevel=0, *, view="both"):
        return city_object(slab("District / "+name, outside(x), y-dy-base_gap,
                                outside(z), w, h, d, mat, bevel), view)

    def quad(name, points, mat, *, view="both"):
        return city_object(face("District / "+name,
                    [(outside(x), y-dy-base_gap, outside(z)) for x,y,z in points], mat), view)

    def xplot(name, x0, x1, z0, z1, y, mat):
        return quad(name, [(x0,y,z0),(x0,y,z1),(x1,y,z1),(x1,y,z0)], mat)

    # Different depth on these 3D slabs shows where the side street and
    # canal meet. Ground never runs through the office facade.
    xplot("Street curb shadow", -11.05, 15.56, 5.04, 15.46, -.212, "city_road")
    xplot("South apron limestone", -7.68, 14.78, 5.04, 7.17, -.073, "city_paving")
    xplot("Vehicle lane", -11.05, 15.56, 7.17, 9.50, -.138, "city_road")
    xplot("Far sidewalk", -11.05, 15.55, 9.50, 15.46, -.079, "city_paving")
    xplot("West canal walk", -9.03, -7.68, -9.8, 7.17, -.077, "city_concrete")
    xplot("Canal water", -11.68, -9.04, -11.2, 8.96, -.174, "city_canal")
    xplot("Canal far promenade", -15.57, -11.68, -11.2, 8.96, -.092, "city_paving")
    xplot("North street", -11, 15.3, -15.46, -4.97, -.102, "city_road")
    xplot("North sidewalk", -10.95, 12.80, -9.25, -5.22, -.069, "city_paving")
    # Connect the previously floating eastern service wing to the block.
    # The paved apron runs below (never through) the lift or ground landing.
    xplot("East service court",7.48,12.32,-5.03,5.04,-.082,"city_paving")
    xplot("East service walk",12.32,13.71,-5.22,5.04,-.077,"city_concrete")
    xplot("East planted verge",13.71,14.78,-5.22,5.04,-.080,"city_planting")
    for x in (-7.35, -3.2, 2.35, 6.55, 11.9):
        xplot("Lane marker", x-.41, x+.41, 8.19, 8.25, -.132, "city_paint")
    for x in (-1.35, -1.01, -.67, -.33, .01):
        xplot("Pedestrian crossing", x, x+.13, 7.39, 9.20, -.131, "city_paint")
    for z in (-7.20, -3.21, 3.31):
        xplot("Canal reflections", -10.85, -9.38, z, z+.057, -.170, "city_haze")

    # Broad, offset crowns and an open trunk read as street-canopy trees,
    # not conical shrubs. A dark lower ring models the shaded undersides.
    # The lean, height and silhouette vary; these are local editable meshes.
    def tree(name,x,z,size,lean):
        s=size;h=s*1.13;k=s*.038
        quad(name+" · trunk east", [(x-k,-.04,z),(x+k,-.04,z),(x+k+lean,h,z),(x-k+lean,h,z)],"city_terra")
        quad(name+" · trunk north", [(x,-.04,z-k),(x,-.04,z+k),(x+lean,h,z+k),(x+lean,h,z-k)],"city_terra")
        outline=((-0.48,-.31),(-.58,.13),(-.16,.45),(.34,.39),(.56,-.04),(.27,-.40))
        # Two asymmetric rings break the old single-tip pyramid silhouette.
        # A three-point high crown joins six unequal outer boughs (sixteen
        # crown faces after triangulation, fewer than a single modest bevelled planter box).
        rim=[(x+lean+s*u,s*(1.06+.075*((i+1)%3)),z+s*v) for i,(u,v) in enumerate(outline)]
        upper=[(x+lean+s*u,s*h,z+s*v) for u,h,v in
               ((-.36,1.49,-.08),(.08,1.72,.25),(.35,1.55,-.23))]
        base=(x+lean,s*.72,z)
        for i,a in enumerate(rim):
            quad(name+" · shaded crown",[rim[(i+1)%6],a,base],"city_tree")
        for j,u in enumerate(upper):
            a,b,c=rim[2*j],rim[2*j+1],rim[(2*j+2)%6]
            u1=upper[(j+1)%3]
            quad(name+" · flared branch",[a,b,u],("city_leaf","sage","city_tree")[j])
            quad(name+" · open crown",[b,c,u1,u],("city_leaf","city_tree","city_planting")[j])
        quad(name+" · high crown",upper,"city_leaf")

    for i,(x,z,scale,lean) in enumerate(((-5.55,6.14,1.65,-.06),(5.44,6.14,1.57,.09),
                                        (-8.40,2.71,1.42,.035))):
        w=(2.82 if i<2 else 1.14);d=.79;bed=.276
        box("Rain garden / low stone wall",x,-.071,z,w,bed+.071,d,"city_concrete")
        xplot("Rain garden / planted strip",x-w/2+.07,x+w/2-.07,z-d/2+.065,z+d/2-.065,bed+.004,"city_planting")
        if i<2:
            # Oak-capped ends on the planted side, never in the entry axis.
            a=x+(.87 if i==0 else -.87)
            box("Rain garden / timber seat",a,bed+.009,z,.88,.104,d+.06,"walnut2")
            xplot("Rain garden / seat inlay",a-.412,a+.412,z-.07,z-.057,bed+.115,"walnut")
        tree(f"Linden {i+1}",x,z,scale,lean)
    box("Canal balustrade", -9.037, -.076, .72, .066, .185, 11.93, "city_shadow")

    def elevation(name, x,z,w,d,h,material,crown,side):
        y0 = -.07
        view = "walk-only" if side=="south" else "both"
        # Neighbours sit on solid paving. Their hidden underside adds no
        # view and repeated three times it needlessly crowds the model budget.
        def mass(label,cx,base,cz,breadth,height,depth,tint):
            xa,xb=cx-breadth/2,cx+breadth/2;za,zb=cz-depth/2,cz+depth/2;cap=base+height
            ring=[(xa,za),(xa,zb),(xb,zb),(xb,za)]
            for i,(px,pz) in enumerate(ring):
                qx,qz=ring[(i+1)%4]
                quad(label+" · masonry",[(px,base,pz),(qx,base,qz),(qx,cap,qz),(px,cap,pz)],tint,view=view)
            quad(label+" · roof",[(px,cap,pz) for px,pz in ring],tint,view=view)
        mass(name, x, y0, z, w, h, d, material)
        if crown:
            mass(name+" · inset crown", x+.09, h+y0-.002, z-.06, w*.73,
                 crown*.60, d*.65, "city_haze")
        # Setback relief is picked out with two muted continuous ribbon
        # bands, never thousands of individual decorative quads.
        rit=.011
        featured = name in {"Pier 06 offices", "Tidal Exchange", "Well House"}
        bands = ((.34,"city_shadow"),(.63,"city_haze")) if not featured else ((.37,"city_glass"),(.68,"city_haze"))
        for f,tint in bands:
            y = y0+h*f
            bays = ((-.42,-.18),(-.14,.14),(.18,.42)) if featured else ((-.415,.415),)
            for lo,hi in bays:
                if side == "west":
                    edge=x+w/2+rit
                    quad(name+" · balcony reveal", [(edge,y,z+d*hi),(edge,y,z+d*lo),
                         (edge,y+.18,z+d*lo),(edge,y+.18,z+d*hi)], tint, view=view)
                else:
                    edge=z+(d*.5+rit)*(1 if side=="north" else -1)
                    order = [(x+w*lo,y,edge),(x+w*hi,y,edge),
                             (x+w*hi,y+.18,edge),(x+w*lo,y+.18,edge)]
                    quad(name+" · ribbon reveal", order if side=="north" else order[::-1], tint, view=view)

    for wing,row in (("south", SOUTH),("west", WEST),("north", NORTH)):
        for name,x,z,w,d,h,material,crown in row:
            elevation(name,x,z,w,d,h,material,crown,wing)

    # Background enclosure lives well beyond the glazing and physical street.
    # A shallow overhead piece joins the far walls: it covers the sky for
    # upward looks without exceeding the 8 m local Y limit or touching roofs.
    # Only the far atmospheric cloud is planar; all nearby buildings, trees,
    # paving and the canal have true scene depth.
    roof = dy+7.89
    quad("South atmosphere", [(-15.62,-.23,15.68),(15.58,-.23,15.68),
                              (15.58,roof,15.68),(-15.62,roof,15.68)], "city_sky", view="walk-only")
    quad("West atmosphere", [(-15.62,-.23,-15.64),(-15.62,-.23,15.68),
                            (-15.62,roof,15.68),(-15.62,roof,-15.64)], "city_sky", view="walk-only")
    quad("North atmosphere", [(15.58,-.23,-15.64),(-15.62,-.23,-15.64),
                             (-15.62,roof,-15.64),(15.58,roof,-15.64)], "city_sky_shaded", view="walk-only")
    quad("Upper sky", [(-15.62,roof,-15.64),(15.58,roof,-15.64),
                       (15.58,roof,15.68),(-15.62,roof,15.68)], "city_sky_shaded", view="walk-only")
    quad("East atmosphere", [(15.58,-.23,15.68),(15.58,-.23,-15.64),
                            (15.58,roof,-15.64),(15.58,roof,15.68)], "city_sky_shaded", view="walk-only")
    quad("Distant ground", [(-15.62,-.23,-15.64),(-15.62,-.23,15.68),
                            (15.58,-.23,15.68),(15.58,-.23,-15.64)], "city_concrete", view="walk-only")
    quad("Iridescent morning cloud", [(-9.8,6.10,15.59),(-13.15,6.28,15.59),
                                       (-5.21,6.73,15.59),(1.26,6.61,15.59),
                                       (-4.76,6.27,15.59)], "city_cloud", view="walk-only")
