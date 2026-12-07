"""Bake the offline MakeHuman OBJ and measured joints to a bounded, shared Blender mesh.
blender -b -t 1 --python-exit-code 1 --python bake.py -- input_dir output.json [preview.blend]
"""
import bpy, bmesh, json, math, sys
from pathlib import Path
from mathutils import Vector as V, Quaternion
from mathutils.bvhtree import BVHTree
from math import sin, cos, pi
inputs, output, *optional = sys.argv[sys.argv.index('--')+1:]
src = Path(inputs); obj_file=src/'adult.obj'
assert obj_file.read_text().startswith('# MakeHuman exported OBJ')
J={k:V(p)*.1 for k,p in json.loads((src/'joints.json').read_text()).items()}
P=['stand','sit','walkA','walkB']
slots=['skin','hair','jacket','shirt','trouser','shoe','lapel','badge','iris','sclera']
palette=[
['#bd896e','#2a211e','#285660','#efece2','#28343e','#232729','#356771','#e0b76e','#3d2a24','#dccbc1'],
['#8d5a41','#201c1c','#384564','#d4e2ec','#252a38','#302925','#4d5e80','#a2c9c9','#30241f','#c4b0a4'],
['#dda889','#523a31','#65504a','#eee4d7','#3d4047','#312c2a','#82685e','#f0c778','#46352e','#ecd8ca'],
['#a87153','#31292a','#53604e','#e5e9dd','#3b403b','#2b2926','#64735f','#b7d9d2','#392823','#d5bfb0'],
]
# Material, influence label, geometry; all rest values retain MakeHuman's original front +Z.
rest=[]; weights=[]; inds=[]; materials=[]
def vertex(co,weight):
    r=len(rest);rest.append(V(co));weights.append(weight);return r
def tri(a,b,c,m):
    if (rest[b]-rest[a]).cross(rest[c]-rest[a]).length_squared > 1e-14:
        inds.extend([a,b,c]); materials.append(slots.index(m))
def polygon(points,m,weight='trunk'):
    ids=[vertex(p,weight) for p in points]
    for k in range(1,len(ids)-1):tri(ids[0],ids[k],ids[k+1],m)
def tube(rings,m,n=8):
    """Closed rings. tuple center/radiusX/radiusZ/bone; local Y is vertical."""
    rows=[]
    for center,rx,rz,w in rings:
        rows.append([vertex(V(center)+V((rx*cos(2*pi*i/n),0,rz*sin(2*pi*i/n))),w) for i in range(n)])
    for a,b in zip(rows,rows[1:]):
        for i in range(n):
            k=(i+1)%n;tri(a[i],b[i],b[k],m);tri(a[i],b[k],a[k],m)
    for row,reverse in [(rows[0],True),(rows[-1],False)]:
        for i in range(1,n-1):
            a,b,c=row[0],row[i],row[i+1]
            tri(a,b,c,m) if reverse else tri(a,c,b,m)
def ball(c,r,m,w='trunk',n=7):
    c=V(c);rings=[]
    for angle in [-1.31,0,1.31]:
        rings.append((c+V((0,r[1]*sin(angle),0)),r[0]*cos(angle),r[2]*cos(angle),w))
    tube(rings,m,n)
def limb(sections,m,n=6):
    """Perpendicular garment sections around official joint positions."""
    rows=[]
    for i,(c,rx,rz,w) in enumerate(sections):
        c=V(c);axis=(V(sections[min(i+1,len(sections)-1)][0])-V(sections[max(0,i-1)][0])).normalized()
        side=axis.cross(V((0,0,1))).normalized();front=side.cross(axis).normalized()
        rows.append([vertex(c+side*(rx*cos(2*pi*k/n))+front*(rz*sin(2*pi*k/n)),w) for k in range(n)])
    for a,b in zip(rows,rows[1:]):
        for i in range(n):
            k=(i+1)%n;tri(a[i],a[k],b[k],m);tri(a[i],b[k],b[i],m)
    # Closed torso/cuffs/shoes intersect both ends of these garment lengths.
    # Hidden caps waste triangles and can poke out of a posed shoulder.
    if m=='shirt':
        row=rows[-1]
        for i in range(1,n-1):tri(row[0],row[i+1],row[i],m)

# Exported visible body only, no stock textures, garments, human photos, or add-ons.
vs=[];fs=[]
for line in obj_file.read_text().splitlines():
    if line.startswith('v '): vs.append(V(tuple(map(float,line.split()[1:4])))*.1)
    elif line.startswith('f '): fs.append(tuple(int(x.partition('/')[0])-1 for x in line.split()[1:]))
def bake_body_piece(name,mask,budget,w):
    faces=[f for f in fs if mask(sum((vs[i] for i in f),V())/len(f))]
    vertices=sorted(set(i for f in faces for i in f));key={old:i for i,old in enumerate(vertices)}
    mesh=bpy.data.meshes.new(name);mesh.from_pydata([tuple(vs[i]) for i in vertices],[],[tuple(key[i] for i in f) for f in faces]);mesh.update()
    o=bpy.data.objects.new(name,mesh);bpy.context.collection.objects.link(o);bpy.context.view_layer.objects.active=o
    if name.startswith('Hand'):
        # A convex envelope of the actual exported hand preserves the full palm,
        # thumb and fingertips at diorama scale. A voxel pass over an open wrist
        # can silently delete the palm; a cheap hull does not have that failure.
        bm=bmesh.new()
        for idx in vertices: bm.verts.new(vs[idx])
        result=bmesh.ops.convex_hull(bm,input=list(bm.verts))
        hull=[face for face in result['geom'] if isinstance(face,bmesh.types.BMFace)]
        coords=[];mapping={};polys=[]
        for face in hull:
            poly=[]
            for vert in face.verts:
                if vert not in mapping: mapping[vert]=len(coords);coords.append(tuple(vert.co))
                poly.append(mapping[vert])
            polys.append(poly)
        hullmesh=bpy.data.meshes.new('Measured palm');hullmesh.from_pydata(coords,[],polys);hullmesh.update();o.data=hullmesh;bm.free()
    o.data.calc_loop_triangles()
    d=o.modifiers.new('Baked low-detail surface','DECIMATE');d.ratio=min(1,budget/max(1,len(o.data.loop_triangles)));d.use_collapse_triangulate=True
    bpy.ops.object.modifier_apply(modifier=d.name);o.data.calc_loop_triangles()
    def point(v):
        if name.startswith('Hand'):
            wrist=J['wrist.'+name[-1]]
            return wrist+(v.co-wrist)*.83
        return v.co
    ids={v.index:vertex(point(v),w) for v in o.data.vertices}
    for f in o.data.loop_triangles:
        a,b,c=(ids[i] for i in f.vertices);center=(rest[a]+rest[b]+rest[c])/3
        threshold=.742+max(-.045,min(.043,(center.z-.071)*.78))+.085*center.x
        mat='hair' if name=='Face and neck' and center.y>threshold-.008 else 'skin'
        tri(a,b,c,mat)
    bpy.data.objects.remove(o,do_unlink=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bake_body_piece('Face and neck',lambda c:c.y>.549 and (c.y>.585 or abs(c.x)<.068),249,'trunk')
for sign,s in [(1,'L'),(-1,'R')]:
    wrist=J['wrist.'+s];finger=J['finger3-1.'+s];axis=(finger-wrist).normalized()
    bake_body_piece('Hand '+s,lambda c:(c-wrist).dot(axis)>-.016 and c.x*sign>.35,48,'fore.'+s)
# Original tailored jacket: straight hem, shaped shoulders and neck seam, woven shirt,
# two separate notched lapels, horizontal breast pocket and metal badge, original trousers.
def ring(y,rx,rz,z,w='trunk'):return ((0,y,z),rx,rz,w)
tube([ring(.002,.178,.114,.015),ring(.086,.173,.115,.022),ring(.265,.138,.105,.042),ring(.437,.168,.111,.034),ring(.509,.181,.098,.027),ring(.558,.117,.072,.026),ring(.582,.058,.050,.023)],'jacket',8)
for sign in [-1,1]:
    def side(points,m):polygon([(sign*x,y,z) for x,y,z in points],m)
    side([(0,.531,.108),(.063,.568,.083),(.049,.44,.145),(0,.345,.152)],'shirt')
    side([(.059,.568,.085),(.116,.528,.102),(.085,.504,.128),(.103,.478,.129),(.009,.344,.154),(.040,.456,.149)],'lapel')
    side([(.004,.538,.109),(.059,.569,.087),(.052,.507,.120),(.012,.522,.120)],'shirt')
polygon([(.065,.453,.141),(.116,.453,.126),(.114,.445,.128),(.065,.445,.143)],'badge')
tube([ring(-.045,.162,.105,.012),ring(.033,.175,.111,.011),ring(.100,.158,.108,.018)],'trouser',8)
for s,sgn in [('L',1),('R',-1)]:
    a,e,h=(J[x+'.'+s] for x in ('upperarm01','lowerarm01','wrist'))
    up,fo='arm.'+s,'fore.'+s
    limb([(a+V((-.037*sgn,.016,0)),.051,.053,up),(a+V((-.014*sgn,.002,0)),.066,.071,up),(a.lerp(e,.31),.066,.062,up),(e,.055,.052,fo),(e.lerp(h,.67),.045,.042,fo),(h,.038,.038,fo)],'jacket')
    limb([(e.lerp(h,.94),.039,.039,fo),(h+(h-e).normalized()*.011,.037,.039,fo)],'shirt',n=5)
    a,k,f=(J[x+'.'+s] for x in ('upperleg01','lowerleg01','foot'))
    t,l,ft='thigh.'+s,'shin.'+s,'foot.'+s
    limb([(a+V((0,.041,0)),.091,.11,t),(a.lerp(k,.36),.087,.093,t),(k,.066,.069,l),(k.lerp(f,.50),.063,.064,l),(f,.054,.059,l)],'trouser')
    tube([(f+V((0,-.067,.06)),.063,.136,ft),(f+V((0,-.033,.061)),.064,.136,ft),(f+V((0,.012,.017)),.055,.072,ft)],'shoe',6)
    eye=J['eye.'+s]
    # Subtle inset eye geometry, not painted-on black beads.
    ball(eye+V((0,0,.010)),(.017,.009,.015),'sclera',n=4)
    polygon([(eye.x-.009,eye.y,eye.z+.026),(eye.x,eye.y+.008,eye.z+.027),(eye.x+.009,eye.y,eye.z+.026),(eye.x,eye.y-.008,eye.z+.027)],'iris')
    polygon([(eye.x-.019,eye.y+.019,eye.z+.026),(eye.x+.018,eye.y+.020,eye.z+.022),(eye.x+.016,eye.y+.025,eye.z+.021),(eye.x-.017,eye.y+.024,eye.z+.025)],'hair')
# Fit a continuous hand-combed cap to the exported MakeHuman scalp rather than
# painting whole decimated forehead triangles. The measured silhouette stays generic.
hairfaces=[f for f in fs if all(vs[i].y>.60 for i in f)]
bvh=BVHTree.FromPolygons(vs,hairfaces)
rows=[]; count=12
for level in (0,.58,.91):
    row=[]
    for k in range(count):
        angle=2*pi*k/count; dx,dz=cos(angle),sin(angle)
        low=.727+.047*dz+.009*dx+.003*math.sin(2*angle)
        h=low+(.846-low)*level
        ray=V((dx,0,dz));c=V((0,h,.055));hit=bvh.ray_cast(c+ray*.3,-ray,.35)[0]
        if hit is None:hit=c+ray*(.021+.052*(1-level))
        offset=.009+.006*max(0,dx)*sin(pi*level)
        row.append(vertex(hit+ray*offset+V((-.005*level,.003+.004*level,0)),'trunk'))
    rows.append(row)
for a,b in zip(rows,rows[1:]):
    for i in range(count):
        k=(i+1)%count;tri(a[i],b[i],b[k],'hair');tri(a[i],b[k],a[k],'hair')
top=vertex((-.008,.858,.043),'trunk')
for i in range(count):tri(rows[-1][i],top,rows[-1][(i+1)%count],'hair')
optional_ranges=[]
start=len(materials)
ball(V((0,.747,-.049)),(.048,.047,.042),'hair',n=6)
optional_ranges.append([start,len(materials),[1,3]])
start=len(materials)
for sign in [-1,1]:
    cx=sign*.032; z=.155; cy=.729
    rim=[(-.022,.010),(-.012,.014),(.015,.012),(.022,.004),(.017,-.012),(-.013,-.013),(-.021,-.005)]
    for k in range(len(rim)):
        a,b=rim[k-1],rim[k]
        polygon([(cx+a[0],cy+a[1],z),(cx+b[0],cy+b[1],z),(cx+b[0]*.83,cy+b[1]*.73,z+.001),(cx+a[0]*.83,cy+a[1]*.73,z+.001)],'hair')
    polygon([(sign*.053,.735,.154),(sign*.073,.735,.096),(sign*.074,.731,.096),(sign*.053,.732,.154)],'hair')
polygon([(-.013,.732,.155),(.013,.732,.155),(.013,.735,.155),(-.013,.735,.155)],'hair')
optional_ranges.append([start,len(materials),[2,3]])
# Measured joint chains, quaternion for bind→pose; all postures share one index buffer.
def chain(trans,w0,w1,w2,a,b,c,ta,db,dc):
    tb=ta+V(db).normalized()*(b-a).length;tc=tb+V(dc).normalized()*(c-b).length
    trans[w0]=(a,ta,(b-a).rotation_difference(tb-ta));trans[w1]=(b,tb,(c-b).rotation_difference(tc-tb))
    if w2: trans[w2]=(c,tc,Quaternion())
def make_pose(mode):
    shift=V((0,.814 if mode!='sit' else .445,0))
    trans={'trunk':(V(),shift,Quaternion())}
    for s,sgn in [('L',1),('R',-1)]:
        cyc=sgn*(1 if mode=='walkA' else -1 if mode=='walkB' else 0)
        a,b,c=(J[x+'.'+s] for x in ('upperarm01','lowerarm01','wrist'))
        db=(sgn*.075,-.17,.085) if mode=='sit' else (sgn*.033,-.24,-.02-cyc*.095)
        dc=(sgn*-.018,-.018,.208) if mode=='sit' else (sgn*-.018,-.205,.060-cyc*.085)
        chain(trans,'arm.'+s,'fore.'+s,None,a,b,c,a+shift,db,dc)
        a,b,c=(J[x+'.'+s] for x in ('upperleg01','lowerleg01','foot'))
        db=(sgn*.020,-.02,.39) if mode=='sit' else (sgn*.013,-.41,.023+cyc*.135)
        dc=(sgn*-.005,-.38,-.032) if mode=='sit' else (sgn*.005,-.38,-.022+cyc*.070)
        chain(trans,'thigh.'+s,'shin.'+s,'foot.'+s,a,b,c,a+shift,db,dc)
    result=[t+q@(v-f) for v,w in zip(rest,weights) for f,t,q in [trans[w]]]
    ground=min(p.y for p in result)
    return [V((p.x,p.y-ground,p.z)) for p in result], .802+shift.y-ground
poses={};heads={};world={}
for name in P:
    co,head=make_pose(name);world[name]=co;poses[name]=[round(v*1000) for p in co for v in p];heads[name]=[0,round(head*1000),60]
# Tiny signed local controls (one nibble of precision) for hand articulation. No
# skeleton, camera, input file, remote identifier or individual identity is shipped.
arm=[]
for co,w in zip(rest,weights):
    if not w.startswith('fore.'): arm.append(0);continue
    side=w[-1];e=J['lowerarm01.'+side];h=J['wrist.'+side];axis=h-e
    u=max(0,min(1,(co-e).dot(axis)/axis.length_squared))
    arm.append(round(7*u)*(1 if side=='L' else -1))
m={'format':'market-desk-makehuman-v1','units':'mm','front':'+Z','up':'+Y','source':{'tool':'MakeHuman 1.3.0 standalone core','base':'hm08','revision':'1f508f6083b2f823dab15de924b3bde72e08d77c','baseSha256':'8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c','sourceAssetLicense':'CC0-1.0','meshBake':'Blender '+bpy.app.version_string},'slots':slots,'palettes':[dict(zip(slots,p)) for p in palette],'indices':inds,'materials':materials,'optionalRanges':optional_ranges,'arm':arm,'poses':poses,'head':heads}
Path(output).write_text(json.dumps(m,separators=(',',':'))+'\n')
print('MAKEHUMAN BAKE',len(rest),'vertices;',len(materials),'triangles;',Path(output).stat().st_size,'bytes')
if optional:
    script=Path(__file__).with_name('preview.py');exec(compile(script.read_text(),str(script),'exec'))
