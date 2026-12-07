"""Original bronze-and-limestone headquarters envelope (browser coordinates)."""

def west(level, *, slab, face):
    """Cutaway keeps the west return; open slots show genuine scene depth."""
    slab("West / limestone window apron",-7.405,0,0,.21,.53,9.49,"lightstone")
    slab("West / high insulated spandrel",-7.41,2.58,0,.23,.54,9.49,"plaster")
    slab("West / deep sill",-7.39,.487,0,.29,.067,9.47,"stone")
    slab("West / reveal head",-7.39,2.54,0,.29,.057,9.46,"stone")
    # Extends all the way into the south frame, including the old corner gap.
    for z in (-4.60,-2.74,-.91,.92,2.75,4.60):
        slab("West / primary uprights",-7.42,.515,z,.18,2.08,.105,"slate")
        slab("West / exterior bronze blade",-7.55,.477,z,.15,2.17,.042,"bronze")
    # The glazing is open at eye level. Narrow angled reveal highlights imply glass,
    # but do not place opaque quads in the aperture.
    for z in (-3.675,-1.825,0,1.825,3.675):
        slab("West / bronze muntins",-7.467,.51,z,.053,2.05,.032,"bronze")
        slab("West / sky reflection strip",-7.471,2.405,z,.018,.105,1.73,"glass")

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
        slab("Street / bronze fin subframe",x,.53,4.73,.093,2.04,.22,"slate")
        slab("Street / projecting bronze fin",x,.51,4.906,.062,2.095,.17,"bronze")
    for x in (-6.40,-4.285,-2.145,0,2.145,4.285,6.40):
        if not spans(level,x-.012,x+.012): continue
        slab("Street / secondary glazing frame",x,.547,4.767,.032,2.024,.087,"silver")
    for x in (-7.45,7.45):
        slab("Street / corner limestone pier",x,.0,4.903,.25,3.115,.345,"lightstone",.04)
        slab("Street / corner brass seam",x,.17,5.078,.048,2.89,.025,"bronze")

def roof(level, *, slab, face, rod):
    if level != 3: return
    slab("Roof / floating stone crown",0,3.12,.01,15.10,.16,9.76,"slate",.06)
    slab("Roof / standing seam zinc",0,3.279,.05,14.88,.059,9.55,"silver",.06)
    for z in (-3.96,-2.98,-1.99,-.99,0,.99,1.98,2.97,3.96):
        slab("Roof / standing seam",0,3.332,z,14.73,.018,.017,"slate")
    for z in (-4.747,4.79):
        slab("Roof / pale perimeter parapet",0,3.33,z,14.91,.37,.13,"plaster")
        slab("Roof / bronze copings",0,3.685,z,14.99,.034,.19,"bronze")
    for x in (-7.44,7.44):
        slab("Roof / pale return parapet",x,3.33,0,.135,.37,9.50,"plaster")
        slab("Roof / bronze return coping",x,3.685,0,.179,.034,9.54,"bronze")
    for x,z,w,d in ((-4.65,.61,3.24,1.02),(3.56,1.05,3.67,1.16),(-1.0,-3.66,2.51,.65)):
        slab("Roof / gravel strip",x,3.345,z,w,.065,d,"stone",.07)
        slab("Roof / sedum bed",x,3.405,z,w-.12,.114,d-.10,"leaf",.08)
        slab("Roof / sedum relief",x+.14,3.509,z+.10,w*.63,.061,d*.52,"sage",.11)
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
