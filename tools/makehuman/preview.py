"""Optional native proof for bake.py (requires its baked output context)."""
def material(hexcol):
    mat=bpy.data.materials.new(hexcol)
    rgb=[int(hexcol[i:i+2],16)/255 for i in (1,3,5)]
    col=tuple(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in rgb)+(1,)
    mat.diffuse_color=col;mat.use_nodes=True
    shader=mat.node_tree.nodes.get('Principled BSDF');shader.inputs['Base Color'].default_value=col;shader.inputs['Roughness'].default_value=.78
    return mat
for idx,pose in enumerate(['stand','sit','walkA','walkB']):
    visible=[i for i in range(len(materials)) if not any(lo<=i<hi and idx not in allow for lo,hi,allow in optional_ranges)]
    points=world[pose];mesh=bpy.data.meshes.new('MakeHuman '+pose)
    mesh.from_pydata([(p.x,-p.z,p.y) for p in points],[],[tuple(inds[3*i:3*i+3]) for i in visible])
    mesh.update();o=bpy.data.objects.new('Generic office adult / '+pose,mesh);bpy.context.collection.objects.link(o)
    o.location.x=(idx-1.5)*.89; o.rotation_euler.z=[-.20,.65,.22,-.4][idx]
    for c in palette[idx]:mesh.materials.append(material(c))
    for face,idxm in zip(mesh.polygons,(materials[i] for i in visible)):face.material_index=idxm
s=bpy.context.scene;s.world=bpy.data.worlds.new('Daylight studio');s.world.use_nodes=True
s.world.node_tree.nodes['Background'].inputs[0].default_value=(.64,.67,.70,1);s.world.node_tree.nodes['Background'].inputs[1].default_value=.7
bpy.ops.mesh.primitive_plane_add(size=200,location=(0,0,-.003));bpy.context.object.data.materials.append(material('#d6d4cb'))
for loc,energy,side in [((-3,-5,6),500,4),((3,0,4),220,2)]:
    lamp=bpy.data.lights.new('Softbox',type='AREA');lamp.energy=energy;lamp.shape='DISK';lamp.size=side
    o=bpy.data.objects.new(lamp.name,lamp);s.collection.objects.link(o);o.location=loc;o.rotation_euler=(V((0,0,.9))-o.location).to_track_quat('-Z','Y').to_euler()
cam=bpy.data.cameras.new('Native proof');c=bpy.data.objects.new(cam.name,cam);s.collection.objects.link(c);s.camera=c
c.location=(.5,-6,2.3);c.rotation_euler=(V((0,0,.83))-c.location).to_track_quat('-Z','Y').to_euler()
cam.type='ORTHO';cam.ortho_scale=3.68
s.render.engine='CYCLES';s.cycles.samples=16;s.cycles.use_denoising=False
s.render.resolution_x=1060;s.render.resolution_y=575;s.render.resolution_percentage=100
s.view_settings.view_transform='Standard';s.render.image_settings.file_format='PNG'
bpy.ops.wm.save_as_mainfile(filepath=str(Path(optional[0]).resolve()))
if len(optional)>1:
    s.render.filepath=str(Path(optional[1]).resolve());bpy.ops.render.render(write_still=True)
