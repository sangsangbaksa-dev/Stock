"""Build an original Market Desk cutaway in Blender; see README.md in this directory."""
import argparse
import runpy
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

args = argparse.ArgumentParser()
args.add_argument("--out", type=Path, required=True, help="destination for the public mesh")
args.add_argument("--blend", type=Path, help="optional editable native scene, outside public/")
cfg = args.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
bpy.ops.wm.read_factory_settings(use_empty=True)

def load_art(module):
    return runpy.run_path(str(Path(__file__).with_name(module+".py")))
facade=load_art("office_facade")
entrance=load_art("office_entrance")
city=load_art("office_city")

# Design in the app's right-handed coordinates (X east, Y up, Z south). Each
# storey is an editable Blender collection; a camera and lights are edit aids,
# not shipped runtime content. No downloaded models, images, typefaces or HDRI.
RISE = 3.12
P = {
    "ink":"#263B3C", "slate":"#516566", "silver":"#A7B6AA", "plaster":"#DADBD0",
    "stone":"#C9C3B1", "lightstone":"#E6E1CF", "sand":"#D9C3A5", "walnut":"#825945",
    "walnut2":"#A47557","oak":"#C49B73","oaklight":"#E9CDA2","bronze":"#C4A063",
    "lamp":"#FFF0C0","green":"#225C51","sage":"#6C9981","moss":"#ACC5A2",
    "blue":"#344D69","aqua":"#729B9D","cream":"#F3E7D0","clay":"#B47D62",
    "burgundy":"#674453","violet":"#9A7888","paper":"#E5DCBF","glass":"#B7D3CB",
    "lcd":"#183438","leaf":"#477F66","leaflight":"#89B38A","shadow":"#A59F8D"
}
P.update(city["CITY_PALETTE"])
materials = {}
for label, hx in P.items():
    m = bpy.data.materials.new(label.title())
    # Authors edit the same sRGB swatches in Blender that browsers receive.
    x = [int(hx[i:i+2],16)/255 for i in (1,3,5)]
    rgb = [(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for v in x]
    m.diffuse_color = (*rgb,1); m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF"); bsdf.inputs["Base Color"].default_value = (*rgb,1)
    bsdf.inputs["Roughness"].default_value = .68 if label not in ("bronze","silver") else .39
    if label in ("bronze","silver"): bsdf.inputs["Metallic"].default_value = .48
    m.use_fake_user=True  # retain unassigned palette swatches on native save
    m["marketdesk_swatch"]=len(materials)
    materials[label]=m

scene=bpy.context.scene
groups={}
for i,n in enumerate(("Operations exchange","Research studio","Council gallery"),1):
    c=bpy.data.collections.new(f"{i:02d} · {n}"); scene.collection.children.link(c); c["marketdesk_floor"]=i; groups[i]=c
lev=1
def to_bl(v):
    x,y,z=v
    return (x,-z,y)
def part(name,verts,faces,color):
    mesh=bpy.data.meshes.new(name); mesh.from_pydata([to_bl(v) for v in verts],[],faces); mesh.update()
    obj=bpy.data.objects.new(name,mesh); groups[lev].objects.link(obj)
    mesh.materials.append(materials[color]); obj.location.z=(lev-1)*RISE
    obj["finish"]=color
    return obj

def slab(tag,x,y,z,w,h,d,m,a=0):
    # Bevel only the *plan* corners of selected pieces; never bevel every
    # hidden box edge. This keeps the small architectural model economical.
    edge=min(a,w*.47,d*.47)
    outline=[(-w/2,-d/2),(w/2,-d/2),(w/2,d/2),(-w/2,d/2)] if not edge else [
        (-w/2+edge,-d/2),(w/2-edge,-d/2),(w/2,-d/2+edge),(w/2,d/2-edge),
        (w/2-edge,d/2),(-w/2+edge,d/2),(-w/2,d/2-edge),(-w/2,-d/2+edge)]
    return extrude(tag,x,y,z,outline,h,m)

def extrude(tag,x,y,z,outline,h,m):
    n=len(outline)
    vs=[(x+u,y+t,z+v) for t in (0,h) for u,v in outline]
    # XZ counterclockwise is downward in right-handed X,Y,Z.
    fs=[tuple(range(n)),tuple(reversed(range(n,2*n)))]
    fs += [(i,i+n,(i+1)%n+n,(i+1)%n) for i in range(n)]
    return part(tag,vs,fs,m)
def oval(tag,x,y,z,w,h,d,m,n=12):
    return extrude(tag,x,y,z,[(w/2*math.cos(i*math.tau/n),d/2*math.sin(i*math.tau/n)) for i in range(n)],h,m)
def rod(tag,a,b,r,m):
    delta=Vector(b)-Vector(a);z=delta.normalized()
    temp=Vector((0,1,0)) if abs(z.y)<.9 else Vector((1,0,0))
    x=z.cross(temp).normalized()*r;y=z.cross(x).normalized()*r
    vs=[tuple(Vector(c)+u*x+v*y) for c in (a,b) for u,v in ((-1,-1),(1,-1),(1,1),(-1,1))]
    return part(tag,vs,[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],m)
def face(tag,points,m):
    return part(tag,points,[tuple(range(len(points)))],m)
def wall_rect(t,x,y,z,w,h,m):
    # Faces point south (+Z) into the room.
    return face(t,[(x-w/2,y,z),(x+w/2,y,z),(x+w/2,y+h,z),(x-w/2,y+h,z)],m)
def floor_rect(t,x,y,z,w,d,m):
    return face(t,[(x-w/2,y,z-d/2),(x-w/2,y,z+d/2),(x+w/2,y,z+d/2),(x+w/2,y,z-d/2)],m)

def digit(t,num,x,y,z,k,m):
    # Original seven-segment floor numerals, independent of installed fonts.
    coords=((0,.97,1,.10),(.89,.53,.11,.45),(.89,.05,.11,.44),(0,0,1,.10),
            (0,.06,.11,.43),(0,.53,.11,.44),(0,.48,1,.10))
    for j in {"0":[0,1,2,3,4,5],"1":[1,2],"2":[0,1,6,4,3],"3":[0,1,6,2,3]}[str(num)]:
        u,v,w,h=coords[j]
        wall_rect(t+" / numeral",x+(u+w/2)*k*.53,y+v*k,z,w*k*.53,h*k,m)
def leaf(t,x,y,z,sz):
    oval(t+" / pot",x,y,z,.46*sz,.48*sz,.46*sz,"clay",8)
    oval(t+" / soil",x,y+.47*sz,z,.385*sz,.023*sz,.385*sz,"ink",8)
    for i in range(6):
        ang=i*2.39996
        dy=(.50+.14*(i%3))*sz
        a=Vector((x,y+.48*sz,z));b=a+Vector((.22*math.cos(ang)*sz,dy,.22*math.sin(ang)*sz))
        rod(t+" / stem",a,b,.014*sz,"green")
        tip=b+Vector((.36*sz*math.cos(ang),.11*sz,.36*sz*math.sin(ang)))
        u=Vector((-.12*sz*math.sin(ang),0,.12*sz*math.cos(ang)));mid=b.lerp(tip,.48)
        lo=mid+Vector((0,-.028*sz,0)); corners=[tuple(b),tuple(mid+u),tuple(tip),tuple(mid-u),tuple(lo)]
        part(t+" / leaf",corners,[(0,1,4),(1,2,4),(2,3,4),(3,0,4),(0,3,2,1)],"leaflight" if i%3==0 else "leaf")
def seat(t,x,z,hue):
    # Align to the legacy inspector ray: LCD centre x-.22; front surface z-.18.
    slab(t+" / trestle A",x-.98,.06,z,.10,.85,.83,"slate")
    slab(t+" / trestle B",x+.98,.06,z,.10,.85,.83,"slate")
    slab(t+" / wire tray",x,.55,z-.32,1.95,.12,.16,"ink")
    slab(t+" / desk",x,.92,z,2.57,.135,1.16,["oaklight","paper","walnut2"][lev-1],.085)
    slab(t+" / return edge",x,.933,z+.578,2.37,.031,.012,hue)
    slab(t+" / monitor base",x-.22,1.06,z-.24,.50,.035,.31,"slate",.035)
    slab(t+" / monitor arm",x-.22,1.08,z-.27,.09,.30,.09,"ink")
    slab(t+" / LCD bezel",x-.22,1.31,z-.24,1.10,.66,.12,"ink",.02)
    wall_rect(t+" / idle glass",x-.22,1.346,z-.177,1.025,.552,"lcd")
    # Deliberately blank display: actual role activity belongs to the UI.
    slab(t+" / keyboard",x-.21,1.061,z+.24,.72,.032,.23,"slate",.025)
    for r in range(3):floor_rect(t+" / key rows",x-.21,1.095,z+.19+r*.047,.58,.013,"silver")
    oval(t+" / mouse",x+.40,1.055,z+.25,.13,.043,.20,"ink",8)
    slab(t+" / notebook",x+.9,1.061,z+.02,.34,.03,.42,hue,.018)
    # A light task chair, correctly facing the display, not a fake live agent.
    zz=z+.86
    for j in range(4):
        ang=math.pi*.25+math.pi*j/2
        end=(x+.31*math.cos(ang),.095,zz+.31*math.sin(ang))
        rod(t+" / castor spoke",(x,.14,zz),end,.035,"ink")
    oval(t+" / column",x,.13,zz,.09,.40,.09,"silver",6)
    slab(t+" / cushion",x,.52,zz,.68,.125,.61,hue,.09)
    slab(t+" / back",x,.64,zz+.271,.62,.53,.092,hue,.04)
    for dx in (-.345,.345):
        slab(t+" / arm",x+dx,.76,zz,.045,.05,.32,"ink")
def staircase(base):
    for x,za,zb,lo in [(8.18,2.70,-1.56,0),(9.62,-1.56,2.70,RISE/2)]:
        for i in range(10):
            z=za+(i+.5)*(zb-za)/10
            y=base+lo+(i+1)*RISE/20
            slab("Folded stair tread",x,y-.104,z,1.20,.104,abs(zb-za)/10+.011,"oaklight")
        for dx in (-.32,.32):
            rod("Stringer / closed steel",(x+dx,base+lo-.049,za),
                (x+dx,base+lo+RISE/2-.049,zb),.047,"slate")
        for dx in (-.58,.58):
            for j in (0,3,6,10):
                z=za+(zb-za)*j/10;y=base+lo+RISE*j/20
                rod("Stair guard",(x+dx,y,z),(x+dx,y+.74,z),.020,"slate")
            rod("Oak stair rail",(x+dx,base+lo+.745,za),(x+dx,base+lo+.745+RISE/2,zb),.036,"bronze")
    slab("Half landing",8.90,base+RISE/2-.105,-1.86,2.64,.105,.63,"oaklight")

def shell(n,accent):
    # Tall north facade/lower west return; south/east cutaway preserved.
    slab("Floating stone plinth",0,-.30,0,15,.26,9.6,"slate")
    slab("Floor perimeter",0,-.045,0,14.97,.046,9.54,["stone","sand","walnut2"][n-1])
    slab("Shadow joint, brass fascia",0,-.107,4.77,14.80,.036,.025,"bronze")
    slab("North mass",0,.0,-4.71,14.95,3.02,.16,"plaster")
    slab("North crown",0,2.90,-4.64,14.99,.16,.27,"slate")
    facade["west"](n,slab=slab,face=face)
    # Facade windows flank a large identifying centre wall. Lighting is geometric, static.
    for x in (-5.99,5.9):
        slab("Window recess",x,.56,-4.58,2.55,2.01,.07,"slate")
        wall_rect("Reflective glazing",x,.64,-4.535,2.41,1.84,"glass")
        for j in range(4):
            wall_rect("Distant city",x-.92+j*.61,.64,-4.527,.43,.40+.13*((j+n)%3),"aqua")
        slab("Facade mullion",x,.63,-4.51,.043,1.86,.04,"silver")
        slab("Sill",x,.53,-4.44,2.66,.085,.24,"oak")
    # Framed column lights and cast geometric shadows.
    for x in (-7.10,7.10):
        slab("Column",x,.015,-4.44,.22,2.88,.26,"stone")
        slab("Column sconce",x,1.63,-4.28,.095,.39,.055,"lamp")
    slab("North finish",-.05,.53,-4.56,8.60,2.18,.11,accent)
    for z in (-3.8,-.7):
        floor_rect("Sunlit sill", -6.85,.006,z, .91,1.68,"lightstone" if n==1 else "sand")
    if n<3:
        for q in range(1,9):floor_rect("Tile setout",-7.46+q*1.58,.007,.02,.014,9.46,"shadow")
        for q in range(1,6):floor_rect("Tile joint",0,.009,-4.73+q*1.57,14.9,.014,"shadow")
    else:
        for q in range(14):
            zz=-4.41+q*.678
            floor_rect("Oak planking",0,.005,zz,14.9,.66,("oak","walnut2","oak")[q%3])
            floor_rect("Butt join",-5.5+(q%4)*2.50,.009,zz,.018,.66,"walnut")
    floor_rect("Raised desk rug",-1.34,.013,-2.02,12.04,2.61,["sage","aqua","shadow"][n-1])
    # East wing is deliberately open over the stairwell. No fictitious upper slab.
    slab("Lift landing",9.75,-.25,3.73,4.7,.25,2.05,"slate")
    slab("Landing limestone",9.75,.0,3.73,4.7,.025,2.05,"lightstone")
    for x in (7.67,8.51,9.45,10.43,11.44,12.03):
        rod("Baluster",(x,.04,4.68),(x,.94,4.68),.028,"slate")
    rod("Leather handrail",(7.64,.95,4.68),(12.05,.95,4.68),.043,"bronze")
    for x in (7.03,7.20): floor_rect("Wayfinding threshold",x,.029,3.73,.063,1.65,accent)
    slab("Lift interior floor",11.13,-.05,1.84,1.81,.078,1.77,"stone")
    slab("Lift back wall",11.13,.025,1.04,1.85,2.49,.12,"green" if n==1 else "slate")
    for dx in (-.89,.89):
        slab("Lift return",11.13+dx,.025,1.85,.12,2.50,1.71,"silver")
        slab("Bronze portal",11.13+dx,.025,2.63,.14,2.54,.10,"bronze")
    slab("Lift head",11.13,2.40,2.58,1.89,.20,.20,"slate")
    slab("Lift light",11.13,2.40,2.70,1.50,.035,.03,"lamp")
    slab("Call plate",12.03,.94,2.70,.11,.30,.028,"ink")
    wall_rect("Call key",12.03,1.10,2.716,.06,.06,"lamp")
    # Portal intentionally open: never place permanent triangles across animated doors.
    digit("Landing",n,10.94,1.23,1.105,.40,"cream")
    if n<3: staircase(0)
    # Direction signage deliberately above south approach, never blocking the central view.
    for dx in (-.66,.66): rod("Wayfinding suspension",(6.17+dx,2.48,2.89),(6.17+dx,2.91,2.89),.014,"slate")
    slab("Eastway sign",6.17,2.08,2.89,1.67,.41,.065,"ink")
    wall_rect("Wayfinding arrow",6.36,2.236,2.929,.53,.065,"lamp")
    face("Wayfinding arrowhead",[(6.55,2.14,2.93),(6.79,2.265,2.93),(6.55,2.39,2.93)],"lamp")
    digit("Eastway floor",n,5.48,2.13,2.93,.24,"cream")

def operations():
    # One sweeping limestone reception, green felt and milled oak ribs.
    slab("Concierge / base",-.27,.05,1.63,2.47,.91,.78,"green",.19)
    slab("Concierge / bronze plinth",-.27,.07,1.63,2.49,.07,.80,"bronze",.19)
    slab("Concierge / honed top",-.27,.96,1.63,2.67,.13,.93,"lightstone",.22)
    for i in range(13):
        slab("Concierge / reeding",-1.28+i*.165,.19,2.027,.056,.69,.028,"oak")
    slab("Concierge / folio",.47,1.10,1.65,.40,.025,.36,"green",.018)
    # Abstract embossed city atlas. Non-financial artwork, never an alleged live quote.
    for j,(a,b,c,d) in enumerate([(-3.6,.76,-2.72,1.18),(-2.72,1.18,-2.04,1.04),(-2.04,1.04,-.47,1.89),
                                  (-.47,1.89,.51,1.61),(.51,1.61,1.54,2.17),(1.54,2.17,2.66,2.12)]):
        rod("Atlas / vein",(a,b,-4.469),(c,d,-4.469),.026,"bronze")
        if j in (1,3,5): wall_rect("Atlas / node",c,d-.044,-4.428,.092,.092,"lamp")
    for i,(x,y,w,h) in enumerate([(-3.33,1.66,.64,.41),(-2.69,2.12,1.11,.19),(-1.72,1.59,.69,.33),
                                  (-.89,.89,.51,.30),(.25,.92,.91,.24),(1.37,1.20,.87,.21),(2.56,1.57,.61,.31)]):
        wall_rect("Atlas / topography",x,y,-4.496,w,h,"sage")
    for x in (-3.91,-3.14):
        slab("Comms rack",x,.04,2.05,.69,1.22,.77,"ink",.04)
        for j in range(5):
            slab("Rack / blade",x,.20+j*.181,2.452,.55,.12,.015,"slate")
            wall_rect("Rack / grip",x-.15,.225+j*.181,2.464,.11,.025,"silver")
    for x in (-1.15,.59):rod("Pendant / cable",(x,2.47,1.63),(x,2.89,1.63),.012,"slate")
    slab("Pendant / reception",-.28,2.44,1.63,2.12,.078,.15,"bronze",.05)
    slab("Pendant / warm diffuser",-.28,2.431,1.63,1.96,.012,.10,"lamp")

def research():
    # A fitted indigo library with three inset pin-up bays. Repeated sheets,
    # staggered heights, narrow retainer rods and small swatches read at close range.
    for i in range(3):
        x=-2.68+i*2.32
        slab("Pin-up / birch frame",x,.76,-4.456,2.15,1.74,.09,"oaklight",.025)
        wall_rect("Pin-up / linen",x,.82,-4.405,2.04,1.61,["sage","stone","aqua"][i])
        for j in range(3):
            xx=x-.65+j*.64;y=1.01+.15*((i+j)%2);w=.42 if j%2==0 else .49
            wall_rect("Pin-up / diagram",xx,y,-4.395,w,.79,"cream")
            for q in range(3):
                wall_rect("Pin-up / diagram rule",xx-.05+.015*q,y+.13+q*.108,-4.388,w*.59-.025*q,.022,"slate")
            wall_rect("Pin-up / marker",xx,y+.56,-4.385,w*.70,.109,("clay","blue","sage")[(i+j)%3])
    # Low central proofing island preserves a clear view of the direction markers.
    slab("Proof table / base",.47,.075,2.09,.41,.73,1.46,"blue",.09)
    slab("Proof table / top",.47,.79,2.09,.57,.085,1.58,"oaklight",.075)
    for j,c in enumerate(["clay","blue","sage"]):slab("Material chip",.47,.879,1.54+j*.49,.32,.024,.34,c)
    slab("Lounge / oak plinth",-3.33,.12,2.51,2.83,.25,.77,"oak")
    slab("Lounge / seat",-3.33,.33,2.47,2.94,.32,.79,"blue",.11)
    slab("Lounge / back",-3.33,.55,2.76,2.91,.55,.18,"aqua",.07)
    for x in (-4.21,-3.33,-2.45):slab("Lounge / cushion",x,.635,2.42,.80,.08,.53,"glass",.06)
    oval("Low table / pedestal",-3.33,.03,1.24,.51,.40,.44,"slate",8)
    oval("Low table / top",-3.33,.43,1.24,1.60,.08,.69,"oaklight",12)
    slab("Low table / folio",-3.53,.514,1.28,.37,.032,.32,"clay")

def council():
    oval("Tea table / fluted footing",-4.96,.05,2.02,.63,.49,.56,"walnut",10)
    oval("Tea table / tray",-4.96,.54,2.02,1.70,.11,.90,"oaklight",14)
    slab("Tea table / folio",-5.14,.655,2.04,.37,.036,.28,"burgundy",.025)
    leaf("Corner ficus",-6.37,.032,3.61,1.02)
    # Walnut back wall and triptych with a genuine raised relief profile,
    # rather than a painted backdrop. Low bookcase marks the end of the room.
    for j in range(19):
        x=-4.12+j*.46
        slab("Council / walnut lamella",x,.54,-4.47,.34,2.14,.10,("walnut","walnut2","walnut")[j%3])
    for i in range(3):
        x=-2.66+i*1.91
        slab("Gallery / bronze frame",x,1.01,-4.35,1.51,1.38,.065,"bronze")
        wall_rect("Gallery / mounted paper",x,1.055,-4.31,1.41,1.27,"cream")
        wall_rect("Gallery / field",x,1.18,-4.303,1.16,1.00,("sage","aqua","clay")[i])
        face("Gallery / horizon A",[(x-.58,1.18,-4.295),(x+.58,1.18,-4.295),(x+.58,1.64+i*.05,-4.295),
                                   (x-.12,1.48+i*.035,-4.295),(x-.58,1.66,-4.295)],"blue")
        face("Gallery / horizon B",[(x-.58,1.18,-4.282),(x+.58,1.18,-4.282),(x+.58,1.45,-4.282),
                                   (x-.05,1.31,-4.282),(x-.58,1.40,-4.282)],"green")
    floor_rect("Conference / textile border",1.06,.027,1.75,3.66,2.92,"burgundy")
    floor_rect("Conference / textile field",1.06,.029,1.75,3.51,2.77,"violet")
    for x in (.39,1.75):slab("Conference / sculpted feet",x,.035,1.73,.32,.78,.70,"walnut",.11)
    oval("Conference / boat top",1.07,.815,1.73,2.78,.125,1.30,"oaklight",14)
    slab("Conference / recessed port",1.07,.944,1.73,.56,.01,.10,"bronze",.025)
    for xx in (.38,1.76):
        for zz in (.79,2.66):
            slab("Conference chair / base",xx,.12,zz,.42,.32,.38,"walnut",.05)
            slab("Conference chair / cushion",xx,.43,zz,.60,.13,.49,"burgundy",.08)
            slab("Conference chair / back",xx,.55,zz+(.19 if zz>1.7 else -.19),.58,.43,.11,"violet",.045)
    for x in (.33,1.82):rod("Pendant / cable",(x,2.41,1.73),(x,2.88,1.73),.012,"slate")
    for z in (1.49,1.97):slab("Council / pendant rail",1.07,2.40,z,2.00,.052,.04,"bronze")
    for x in (.09,2.05):slab("Council / pendant rail",x,2.40,1.73,.04,.052,.52,"bronze")

def interior(n,accent):
    # Descending stairs belong to the occupied floor in walk mode only.
    # 2 mm recess prevents a coplanar flash against the lower physical flight in transit.
    if n>1: staircase(-RISE-.002)
    spans=entrance["south_front_spans"]
    facade["south"](n,slab=slab,face=face,spans=spans)
    facade["east"](n,slab=slab)
    facade["roof"](n,slab=slab,face=face,rod=rod)
    slab("East / corridor wall",7.42,.0,-1.03,.12,2.90,7.44,"plaster")
    slab("East / doorway header",7.42,2.50,3.71,.12,.40,2.07,accent)
    slab("Ceiling / acoustic field",0,2.915,0,14.92,.14,9.46,"plaster")
    for x in (-5.2,-1.5,2.5,5.4):
        slab("Ceiling / shadow track",x,2.889,-.25,.16,.022,6.52,"slate")
        slab("Ceiling / linear luminaire",x,2.871,-.25,.048,.021,5.97,"lamp")
    for z in (-3.65,3.12):
        slab("Ceiling / collector",0,2.884,z,14.78,.034,.075,"stone")

# Build the original art and tag the cutaway partition before exporting.
primitives=dict(slab=slab,wall_rect=wall_rect,floor_rect=floor_rect,face=face,rod=rod,oval=oval)
for lev in (1,2,3):
    accent=["green","blue","burgundy"][lev-1]
    shell(lev,accent);(operations,research,council)[lev-1]()
    # Floor number as an architectural brass sign rather than an interface tag.
    slab("Storey / blade",3.52,.72,-4.37,.99,1.62,.11,accent)
    digit("Storey / zero",0,3.13,1.05,-4.308,.67,"bronze")
    digit("Storey / number",lev,3.56,1.05,-4.308,.67,"cream")
    pos=[(-5.2,-2.3),(-1.5,-2.3),(2.5,-2.3),(4.9,1.65)]+([(-2.1,1.65)] if lev==3 else [])
    for j,(x,z) in enumerate(pos):seat(f"F{lev} workstation {j+1}",x,z,accent)
    # Same three fitout anchors as the navigation/collision contract.
    slab("Window / radiator cover",5.64,.026,-4.08,1.83,.67,.63,"oak",.06)
    for j in range(9):wall_rect("Radiator vent",4.94+j*.176,.18,-3.759,.062,.36,"slate")
    leaf("Terracotta planter",-6.48,.09,.04,.95);leaf("Landing tree",6.55,.03,-3.18,.94)
    entrance["build_entrance"](lev,**primitives,interior=False)
    before=set(groups[lev].objects)
    interior(lev,accent)
    entrance["build_entrance"](lev,**primitives,interior=True)
    before_city=set(groups[lev].objects)
    city["build_city"](lev,**primitives)
    for ob in groups[lev].objects:
        if ob in before_city: continue
        city_visibility=ob.get("marketdesk_city")
        if city_visibility not in ("both","walk-only"): raise ValueError("Missing city art visibility: "+ob.name)
        if lev>1 or city_visibility=="walk-only":
            # Interior windows need a street in front; aerial landmark cameras must
            # never pass through it. Retain the ground-level street and rear blocks
            # on 1F, rather than drawing three overlapping copies from every floor.
            ob["exterior_hidden"]=True
    for ob in groups[lev].objects:
        if ob not in before: ob["interior"]=True

# Use the very same exporter to rebuild and to re-export hand-edited files.
export=runpy.run_path(str(Path(__file__).with_name("export_office.py")))["export_office"](scene,cfg.out)
if cfg.blend:
    # The native file opens on the editable cutaway, not a stack of opaque roofs.
    # Individual walk-only pieces remain in named collections for editing.
    for n,group in groups.items():
        roof=bpy.data.collections.new("Walking shell · "+str(n));group.children.link(roof)
        for ob in list(group.objects):
            if ob.get("interior"):
                group.objects.unlink(ob);roof.objects.link(ob)
        roof.hide_viewport=True;roof.hide_render=True
    rig=bpy.data.collections.new("Studio preview rig");scene.collection.children.link(rig)
    target=Vector((1.3,0,3.8))
    cam=bpy.data.cameras.new("Axonometric");obj=bpy.data.objects.new("Architectural cutaway camera",cam);rig.objects.link(obj)
    obj.location=(16,-28,21);obj.rotation_euler=(target-obj.location).to_track_quat("-Z","Y").to_euler()
    cam.type="ORTHO";cam.ortho_scale=26;scene.camera=obj
    for name,location,power,size,col in [("Interior fill",(1,-13,5),4300,11,(1,.94,.84)),("Key",(-6,-8,18),4000,12,(1,.91,.77)),("Sky",(6,4,12),2200,10,(.72,.83,1))]:
        data=bpy.data.lights.new(name,"AREA");data.energy=power;data.shape="DISK";data.size=size;data.color=col
        light=bpy.data.objects.new(name,data);rig.objects.link(light);light.location=location
        light.rotation_euler=(target-light.location).to_track_quat("-Z","Y").to_euler()
    scene.world=bpy.data.worlds.new("Studio ambient");scene.world.color=(.18,.21,.21)
    scene.render.engine="CYCLES";scene.cycles.samples=10;scene.cycles.use_denoising=False;scene.render.resolution_x=960;scene.render.resolution_y=720
    scene.render.resolution_percentage=100
    scene["original_art"]="Market Desk · editorial architecture study"
    cfg.blend.parent.mkdir(parents=True,exist_ok=True)
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(cfg.blend.resolve()),compress=True)
print("Blender",bpy.app.version_string,"mesh bytes",cfg.out.stat().st_size,
      "floor vertices/triangles/cutaway prefix",[(len(f["positions"])//3,len(f["triangles"])//4,f["interiorTriangleStart"]) for f in export["floors"]])
