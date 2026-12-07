"""Re-export an edited native Market Desk .blend (run in Blender, not system Python)."""
import argparse
import json
import sys
from pathlib import Path
import bpy


def export_office(scene, out):
    """Export native mesh coordinates and per-face material colours, deterministically."""
    # A hidden walking shell may have stale object world transforms after file reload.
    hidden=[g for g in bpy.data.collections if g.hide_viewport and g.name.startswith("Walking shell")]
    for g in hidden: g.hide_viewport=False
    bpy.context.view_layer.update()
    swatches = sorted((m for m in bpy.data.materials if "marketdesk_swatch" in m),
                      key=lambda m: m["marketdesk_swatch"])
    if not swatches:
        raise ValueError("No Market Desk colour swatches in this .blend")
    def srgb(v):
        return round(255 * min(1, max(0, 12.92*v if v <= .0031308 else 1.055*v**(1/2.4)-.055)))
    def swatch(m):
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        rgb = bsdf.inputs["Base Color"].default_value[:3] if bsdf else m.diffuse_color[:3]
        return "#" + "".join(f"{srgb(v):02X}" for v in rgb)
    index = {m.name:i for i,m in enumerate(swatches)}
    export = {"schema":1,"kind":"market-desk-blender-mesh","unitsPerMetre":1000,
              "palette":[swatch(m) for m in swatches],"floors":[]}
    floors = sorted((g for g in scene.collection.children if "marketdesk_floor" in g),
                    key=lambda g:g["marketdesk_floor"])
    if [g["marketdesk_floor"] for g in floors] != [1,2,3]:
        raise ValueError("Expected three native floor collections")
    for group in floors:
        n=group["marketdesk_floor"]
        lookup={}; loc=[]; tri=[]; cut=None; exterior_end=None
        def visibility(o):
            if o.get("exterior_hidden"):
                if not o.get("interior"): raise ValueError("Walk-only backdrop needs interior flag: "+o.name)
                return 2
            return 1 if o.get("interior") else 0
        objs=sorted((o for o in group.all_objects if o.type=="MESH"),key=lambda o:(visibility(o),o.name))
        for ob in objs:
            if ob.get("interior") and cut is None: cut=len(tri)//4
            if ob.get("exterior_hidden") and exterior_end is None: exterior_end=len(tri)//4
            mesh=ob.data; mesh.calc_loop_triangles(); vi={}
            for v in mesh.vertices:
                co=ob.matrix_world @ v.co
                key=(round(co.x*1000),round((co.z-(n-1)*3.12)*1000),round(-co.y*1000))
                if key not in lookup: lookup[key]=len(loc)//3; loc.extend(key)
                vi[v.index]=lookup[key]
            flip=ob.matrix_world.to_3x3().determinant() < 0
            for t in mesh.loop_triangles:
                q=[vi[k] for k in t.vertices]
                if len(set(q)) != 3: raise ValueError("Degenerate triangle: "+ob.name)
                if flip: q.reverse()
                if t.material_index>=len(ob.material_slots) or ob.material_slots[t.material_index].material is None:
                    raise ValueError("Assign a Market Desk swatch to "+ob.name)
                tri.extend(q+[index[ob.material_slots[t.material_index].material.name]])
        if cut is None or not 0<cut<len(tri)//4: raise ValueError("Missing walking shell: "+group.name)
        storey={"level":n,"positions":loc,"triangles":tri,"interiorTriangleStart":cut}
        if exterior_end is not None:
            if not cut<=exterior_end<=len(tri)//4: raise ValueError("Invalid exterior cutoff: "+group.name)
            storey["exteriorTriangleEnd"]=exterior_end
        export["floors"].append(storey)
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(export,separators=(",",":"),ensure_ascii=True)+"\n",encoding="utf8")
    for g in hidden: g.hide_viewport=True
    return export

if __name__ == "__main__":
    args=argparse.ArgumentParser()
    args.add_argument("--out",required=True,type=Path)
    cfg=args.parse_args(sys.argv[sys.argv.index("--")+1:])
    export_office(bpy.context.scene,cfg.out)
