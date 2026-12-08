"""Check the three integrated facilities in the exported mesh (not generator strings)."""
from collections import Counter
import json
import sys
from pathlib import Path


def validate(model):
    # Check in the cutaway prefix: the shared fitted console must be present
    # when walking AND when selecting facilities from the building overview.
    signatures = [
        {"#B7D3CB": 8, "#6C9981": 4},    # plan walls, reception and desk
        {"#729B9D": 20, "#C4A063": 20},  # two orbital bands
        {"#E5DCBF": 6, "#6C9981": 8},    # terminal lanes
    ]
    for level, (floor, signature) in enumerate(zip(model["floors"], signatures, strict=True),1):
        vertices=floor["positions"]; indices=floor["triangles"]
        backplate=set(); art=Counter(); frame=set()
        for k in range(0,4*floor["interiorTriangleStart"],4):
            i,j,l,material=indices[k:k+4]
            points=[tuple(vertices[n*3:n*3+3]) for n in (i,j,l)]
            color=model["palette"][material]
            if all(2350<=x<=3350 and 1200<=y<=1920 and 3305<=z<=3320 for x,y,z in points):
                # Screen geometry must face the corridor, not the solid frame.
                a,b,c=points
                nz=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
                assert nz>0, f"F{level} back-facing screen surface"
                if color=="#183438": backplate.update(points)
                else: art[color]+=1
            if color=="#263B3C" and all(2290<=x<=3410 and 1080<=y<=1970 and 2940<=z<=3300 for x,y,z in points):
                frame.update(points)
        assert backplate=={(x,y,3305) for x in (2350,3350) for y in (1200,1920)}
        assert frame and [(min(c),max(c)) for c in zip(*frame)]==[(2290,3410),(1080,1970),(2940,3300)]
        assert all(art[color]>=count for color,count in signature.items()), f"F{level} lost functional signage"
        print(f"F{level}: cutaway console, +Z reading surface and {sum(art.values())} sign triangles verified")


if __name__=="__main__":
    path=Path(sys.argv[1] if len(sys.argv)>1 else "public/office-blender-model.json")
    validate(json.loads(path.read_bytes()))
