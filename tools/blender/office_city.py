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
    "city_cloud": "#E1E5DF", "city_paint": "#E8D8B3",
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

    def box(name, x, y, z, w, h, d, mat, bevel=0):
        return slab("District / "+name, outside(x), y-dy-base_gap, outside(z), w, h, d, mat, bevel)

    def quad(name, points, mat):
        return face("District / "+name,
                    [(outside(x), y-dy-base_gap, outside(z)) for x,y,z in points], mat)

    def xplot(name, x0, x1, z0, z1, y, mat):
        return quad(name, [(x0,y,z0),(x0,y,z1),(x1,y,z1),(x1,y,z0)], mat)

    # Different depth on these 3D slabs shows where the side street and
    # canal meet. Ground never runs through the office facade.
    xplot("South apron limestone", -7.68, 14.78, 5.04, 7.17, -.073, "city_paving")
    xplot("Vehicle lane", -11.05, 15.56, 7.17, 9.50, -.138, "city_road")
    xplot("Far sidewalk", -11.05, 15.55, 9.50, 15.46, -.079, "city_paving")
    xplot("West canal walk", -9.03, -7.68, -9.8, 7.17, -.077, "city_concrete")
    xplot("Canal water", -11.68, -9.04, -11.2, 8.96, -.174, "city_canal")
    xplot("Canal far promenade", -15.57, -11.68, -11.2, 8.96, -.092, "city_paving")
    xplot("North street", -11, 15.3, -15.46, -4.97, -.102, "city_road")
    xplot("North sidewalk", -10.95, 12.80, -9.25, -5.22, -.069, "city_paving")
    for x in (-7.35, -3.2, 2.35, 6.55, 11.9):
        xplot("Lane marker", x-.41, x+.41, 8.19, 8.25, -.132, "city_paint")
    for x in (-1.35, -1.01, -.67, -.33, .01):
        xplot("Pedestrian crossing", x, x+.13, 7.39, 9.20, -.131, "city_paint")
    for z in (-7.20, -3.21, 3.31):
        xplot("Canal reflections", -10.85, -9.38, z, z+.057, -.170, "city_haze")

    # Small crown pyramids have different silhouettes as one walks past;
    # they are never represented as billboard trees against the glazing.
    def tree(name, x, z, size):
        k=size*.032; h=size*.77
        quad(name+" · trunk X", [(x-k,-.05,z),(x+k,-.05,z),(x+k,h,z),(x-k,h,z)], "city_terra")
        quad(name+" · trunk Z", [(x,-.05,z+k),(x,-.05,z-k),(x,h,z-k),(x,h,z+k)], "city_terra")
        ring=[(x-size*.38,.70*size,z),(x,.70*size,z+size*.35),
              (x+size*.38,.70*size,z),(x,.70*size,z-size*.35)]
        top=(x,size*1.42,z);low=(x,size*.43,z)
        for j,pt in enumerate(ring):
            other=ring[(j+1)%4]
            quad(name+" · canopy", [pt,other,top], "city_leaf" if j<2 else "city_tree")
            quad(name+" · shade", [other,pt,low], "city_tree")

    for i,(x,z,scale) in enumerate(((-5.55,6.14,1.49),(5.44,6.14,1.48),
                                   (-8.40,2.71,1.18))):
        box("Bioswale planter", x, -.068, z, 1.14, .194, .65, "city_concrete")
        xplot("Bioswale soil", x-.48, x+.48, z-.27, z+.27, .128, "city_planting")
        tree(f"Linden {i+1}", x, z, scale)
    box("Canal balustrade", -9.037, -.076, .72, .066, .185, 11.93, "city_shadow")

    def elevation(name, x,z,w,d,h,material,crown,side):
        y0 = -.07
        box(name, x, y0, z, w, h, d, material)
        if crown:
            box(name+" · inset crown", x+.09, h+y0-.002, z-.06, w*.73,
                crown*.60, d*.65, "city_haze")
        # Setback relief is picked out with two muted continuous ribbon
        # bands, never thousands of individual decorative quads.
        rit=.011
        for f,tint in ((.33,"city_shadow"),(.62,"city_haze")):
            y = y0+h*f
            if side == "west":
                edge=x+w/2+rit
                quad(name+" · balcony reveal", [(edge,y,z+d*.41),(edge,y,z-d*.41),
                      (edge,y+.16,z-d*.41),(edge,y+.16,z+d*.41)], tint)
            else:
                edge=z+(d*.5+rit)*(1 if side=="north" else -1)
                half=w*.415
                order = [(x-half,y,edge),(x+half,y,edge),
                         (x+half,y+.16,edge),(x-half,y+.16,edge)]
                quad(name+" · ribbon reveal", order if side=="north" else order[::-1], tint)

    for wing,row in (("south", SOUTH),("west", WEST),("north", NORTH)):
        for name,x,z,w,d,h,material,crown in row:
            elevation(name,x,z,w,d,h,material,crown,wing)

    # Backdrop only: real 3D foreground always renders in front of the quiet
    # horizon. Tall enough that room window framing clips its top, preserving
    # visible sky at the upper storey rather than showing a dark cutout.
    # The small west/south corner closes the oblique view without leaking sky
    # into the office roof or widening the cutaway camera fit.
    for low,high,mat in ((-.20,3.25,"city_haze"),(3.25,5.15,"city_sky"),
                         (5.15,dy+7.72,"city_cloud")):
        quad("South atmosphere", [(-15.62,low,15.68),(15.58,low,15.68),
                                  (15.58,high,15.68),(-15.62,high,15.68)], mat)
        quad("West atmosphere", [(-15.62,low,-15.64),(-15.62,low,15.68),
                                 (-15.62,high,15.68),(-15.62,high,-15.64)], mat)
        quad("North atmosphere", [(15.58,low,-15.64),(-15.62,low,-15.64),
                                  (-15.62,high,-15.64),(15.58,high,-15.64)], mat)
