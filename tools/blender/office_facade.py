"""Original bronze-and-limestone headquarters envelope (browser coordinates)."""

def in_frame(face,name,x,y,z,w,h,d,material):
    """A four-sided bar joined to solid sill and header: hidden caps omitted."""
    xa,xb=x-w/2,x+w/2
    za,zb=z-d/2,z+d/2
    ring=[(xa,za),(xa,zb),(xb,zb),(xb,za)]
    for i,(px,pz) in enumerate(ring):
        qx,qz=ring[(i+1)%4]
        face(name,[(px,y,pz),(qx,y,qz),(qx,y+h,qz),(px,y+h,pz)],material)

def west(level, *, slab, face):
    """Cutaway keeps the west return; open slots show genuine scene depth."""
    slab("West / limestone window apron",-7.405,0,0,.21,.53,9.49,"lightstone")
    slab("West / high insulated spandrel",-7.41,2.58,0,.23,.54,9.49,"plaster")
    slab("West / deep sill",-7.39,.487,0,.29,.067,9.47,"stone")
    slab("West / reveal head",-7.39,2.54,0,.29,.057,9.46,"stone")
    # Extends all the way into the south frame, including the old corner gap.
    for z in (-4.60,-2.74,-.91,.92,2.75,4.60):
        in_frame(face,"West / primary uprights",-7.42,.515,z,.18,2.08,.105,"slate")
        slab("West / exterior bronze blade",-7.55,.477,z,.15,2.17,.042,"bronze")
    # The glazing is open at eye level. Narrow angled reveal highlights imply glass,
    # but do not place opaque quads in the aperture.
    for z in (-3.675,-1.825,0,1.825,3.675):
        in_frame(face,"West / bronze muntins",-7.467,.51,z,.053,2.05,.032,"bronze")
        face("West / sky reflection strip",[(-7.471,2.405,z-.865),(-7.471,2.510,z-.865),
             (-7.471,2.510,z+.865),(-7.471,2.405,z+.865)],"glass")

def south(level, *, slab, face, spans):
    """Street elevation is visible in walking/exterior; absent from cutaway."""
    # The entry module owns its inset at 1F. Window bays remain physically open.
    for lo,hi in spans(level,-7.49,7.49):
        if hi-lo<.017: continue
        x=(lo+hi)/2;w=hi-lo
        slab("Street / stone base",x,.0,4.735,w,.51,.25,"lightstone")
        slab("Street / bronze sill",x,.495,4.734,w,.055,.34,"bronze")
        slab("Street / upper reveal",x,2.57,4.735,w,.145,.21,"slate")
    slab("Street / upper limestone spandrel",0,2.715,4.733,14.985,.402,.27,"plaster")
    slab("Street / recessed bronze shadow joint",0,2.689,4.884,15.01,.036,.055,"bronze")
    slab("Street / tier string line",0,-.042,4.888,14.97,.075,.029,"walnut")
    for x in (-7.45,-5.35,-3.22,-1.08,1.08,3.22,5.35,7.45):
        if not spans(level,x-.019,x+.019): continue
        in_frame(face,"Street / bronze fin subframe",x,.53,4.73,.093,2.04,.22,"slate")
        slab("Street / projecting bronze fin",x,.51,4.906,.062,2.095,.17,"bronze")
    for x in (-6.40,-4.285,-2.145,0,2.145,4.285,6.40):
        if not spans(level,x-.012,x+.012): continue
        in_frame(face,"Street / secondary glazing frame",x,.547,4.767,.032,2.024,.087,"silver")
    # The high transom is a sequence of cool recessed glass lights rather
    # than a full-height opaque window; at eye height each bay remains open.
    # Light alternating reflections end at the real bronze framing.
    if level>1:
        for i,(a,b) in enumerate(zip((-7.45,-5.35,-3.22,-1.08,1.08,3.22,5.35),
                                      (-5.35,-3.22,-1.08,1.08,3.22,5.35,7.45))):
            face("Street / recessed upper lights",[(a+.07,2.285,4.701),(b-.07,2.285,4.701),
                (b-.07,2.555,4.701),(a+.07,2.555,4.701)],"glass" if i%3 else "city_glass")
        # A folded-profile cornice casts a thin, continuous shadow line.
        face("Street / folded brise soleil",[(-7.38,2.555,4.84),(-7.38,2.51,5.27),
            (7.38,2.51,5.27),(7.38,2.555,4.84)],"bronze")
        face("Street / brise soleil hem",[(-7.38,2.461,5.27),(7.38,2.461,5.27),
            (7.38,2.51,5.27),(-7.38,2.51,5.27)],"slate")
    for x in (-7.45,7.45):
        slab("Street / corner limestone pier",x,.0,4.903,.25,3.115,.345,"lightstone",.04)
        slab("Street / corner brass seam",x,.17,5.078,.048,2.89,.025,"bronze")

def roof(level, *, slab, face, rod):
    if level != 3: return
    slab("Roof / floating stone crown",0,3.12,.01,15.10,.16,9.76,"slate",.06)
    slab("Roof / standing seam zinc",0,3.279,.05,14.88,.059,9.55,"silver",.06)
    # Folded standing seams: only exposed faces, not sealed six-sided rails.
    for z in (-3.96,-2.98,-1.99,-.99,0,.99,1.98,2.97,3.96):
        for side in (-1,1):
            a,b=z+side*.010,z
            face("Roof / folded seam", [(-7.36,3.339,a),(-7.36,3.356,b),
                                         (7.36,3.356,b),(7.36,3.339,a)],"slate")
    for z in (-4.747,4.79):
        slab("Roof / pale perimeter parapet",0,3.33,z,14.91,.37,.13,"plaster")
        slab("Roof / bronze copings",0,3.685,z,14.99,.034,.19,"bronze")
    for x in (-7.44,7.44):
        slab("Roof / pale return parapet",x,3.33,0,.135,.37,9.50,"plaster")
        slab("Roof / bronze return coping",x,3.685,0,.179,.034,9.54,"bronze")
    # Two parallel northlights give the roof a functional silhouette. Opaque
    # zinc slopes face the sun; blue-green clerestories are recessed at north.
    # Flashing, end cheeks and mullions are native geometry, with no alpha
    # layers or texture fetches. Keep roof furniture behind the tenant fascia.
    for x,z,w,d in ((-3.78,-1.60,4.84,1.62),(.96,-1.60,3.46,1.62)):
        xa,xb=x-w/2,x+w/2
        zn,zs=z-d/2,z+d/2
        foot,head,toe=3.365,4.22,3.51
        for xx in (xa,xb):
            face("Northlight / folded zinc cheek",[(xx,foot,zn),(xx,head,zn),
                (xx,toe,zs),(xx,foot,zs)],"slate")
        face("Northlight / standing zinc plane",[(xa,head,zn),(xa,toe,zs),
            (xb,toe,zs),(xb,head,zn)],"city_shadow")
        face("Northlight / sunward flashing",[(xa,foot,zs),(xb,foot,zs),
            (xb,toe,zs),(xa,toe,zs)],"slate")
        face("Northlight / northern clerestory",[(xb,foot,zn),(xa,foot,zn),
            (xa,head,zn),(xb,head,zn)],"glass")
        for f in (.25,.50,.75):
            xx=xa+w*f
            face("Northlight / standing batten",[(xx-.022,head+.015,zn),(xx-.022,toe+.015,zs),
                (xx+.022,toe+.015,zs),(xx+.022,head+.015,zn)],"silver")
            face("Northlight / mullion",[(xx+.024,foot,zn-.009),(xx-.024,foot,zn-.009),
                (xx-.024,head,zn-.009),(xx+.024,head,zn-.009)],"slate")
    for x,z,w,d in ((-3.07,1.90,6.35,1.45),(3.21,1.90,4.91,1.45)):
        bed=3.45
        slab("Roof garden / planted kerb",x,3.35,z,w,.10,d,"slate")
        for i,(lo,hi,tint) in enumerate(((-.48,-.14,"leaf"),(-.13,.16,"sage"),(.17,.48,"city_planting"))):
            ax,bx=x+w*lo,x+w*hi
            za,zb=z-d*.43,z+d*.43
            y=bed+.10+(i%2)*.09
            face("Roof garden / elevated sedum bands",[(ax,y,za),(ax,y,zb),(bx,y,zb),(bx,y,za)],tint)
            face("Roof garden / south return",[(ax,bed,zb),(bx,bed,zb),(bx,y,zb),(ax,y,zb)],"city_tree")
            for xx in (ax,bx):
                face("Roof garden / end grain",[(xx,bed,za),(xx,y,za),(xx,y,zb),(xx,bed,zb)],"city_tree")
    slab("Roof / recessed services pavilion",6.10,3.35,-2.85,2.16,.80,2.06,"slate",.07)
    slab("Roof / service coping",6.10,4.13,-2.85,2.24,.078,2.13,"stone",.065)
    slab("Roof / lift overrun",11.13,2.49,1.85,2.09,.78,1.86,"slate",.055)
    slab("Roof / lift coping",11.13,3.24,1.85,2.16,.103,1.96,"stone",.055)

def east(level, *, slab):
    """Slim continuous service piers, outside the usable lift/stair landing."""
    for z in (.91,2.78):
        slab("East / load-bearing limestone pier",12.17,-.142,z,.17,3.264,.17,"lightstone",.025)
        slab("East / bronze movement joint",12.263,.014,z,.018,3.08,.052,"bronze")
    slab("East / lift screen head",12.17,2.49,1.845,.18,.219,2.01,"slate")
    slab("East / lift screen foot",12.17,-.149,1.845,.18,.184,2.01,"slate")


def corridor(level, *, slab, face):
    """True east-facing clerestories replace the previously blank return.

    The sill stays solid below eye level. The inner walking edge and the
    open lift/stair approach (Z >= 2.69) remain exactly where they were.
    """
    x,z0,z1=7.42,-4.75,2.69
    width=.12
    openings=((-3.94,-2.56),(-1.84,-.46),(.26,1.64))
    def wall(label,y,z0,z1,h):
        if label!="stone pier":
            slab("East corridor / "+label,x,y,(z0+z1)/2,width,h,z1-z0,"plaster")
            return
        # Both end reveals are seen through the window. The hidden top and
        # bottom touch solid wall bands and do not need duplicate triangles.
        in_frame(face,"East corridor / "+label,x,y,(z0+z1)/2,width,h,z1-z0,"plaster")
    wall("limestone apron",0,z0,z1,.92)
    wall("continuous lintel",2.41,z0,z1,.49)
    tail=z0
    for left,right in openings:
        wall("stone pier",.92,tail,left,1.49)
        # Solid east-facing reveal in front of the sill, narrow tinted
        # transom band, and a deeper vertical folded bronze sun blade.
        slab("East corridor / bronze sill",x+.019,.917,(left+right)/2,.192,.053,right-left,"bronze")
        face("East corridor / transom",[(x+.019,2.22,left),(x+.019,2.41,left),
             (x+.019,2.41,right),(x+.019,2.22,right)],"glass")
        mid=(right+left)/2
        face("East corridor / folded shade",[(x+.071,.97,mid-.025),(x+.071,2.41,mid-.025),
             (x+.115,2.41,mid+.042),(x+.115,.97,mid+.042)],"bronze")
        tail=right
    wall("stone pier",.92,tail,z1,1.49)
