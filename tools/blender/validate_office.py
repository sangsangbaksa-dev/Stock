"""Check render budget and topology offline, without Blender or any external packages."""
import gzip
import json
import re
import sys
from pathlib import Path


def validate(p):
    raw=p.read_bytes()
    assert len(raw)<=512*1024, "raw transfer budget"
    assert len(gzip.compress(raw,mtime=0))<=130_000, "gzip budget"
    v=json.loads(raw)
    assert (v["kind"],v["schema"],v["unitsPerMetre"]) == ("market-desk-blender-mesh",1,1000)
    palette=v["palette"]; assert 1<=len(palette)<=64 and all(re.fullmatch(r"#[0-9A-Fa-f]{6}",x) for x in palette)
    assert [f["level"] for f in v["floors"]]==[1,2,3]
    total=0
    for f in v["floors"]:
        l=f["level"];p=f["positions"];t=f["triangles"];n=len(p)//3;m=len(t)//4;k=f["interiorTriangleStart"]
        assert len(p)==3*n and len(t)==4*m and 0<k<m and n<8000
        end=f.get("exteriorTriangleEnd",m);assert type(end) is int and k<=end<=m
        assert all(type(x) is int and abs(x)<=(8000 if i%3==1 else 16000) for i,x in enumerate(p))
        used=set()
        for i in range(0,len(t),4):
            a,b,c,color=t[i:i+4]
            assert all(type(x) is int for x in (a,b,c,color))
            assert len({a,b,c})==3 and 0<=min(a,b,c)<=max(a,b,c)<n and 0<=color<len(palette)
            aa,bb,cc=[p[e*3:e*3+3] for e in (a,b,c)]
            ab=[x-y for x,y in zip(bb,aa)];ac=[x-y for x,y in zip(cc,aa)]
            assert any(ab[(j+1)%3]*ac[(j+2)%3]!=ab[(j+2)%3]*ac[(j+1)%3] for j in range(3)), "collinear face"
            used.update((a,b,c))
        assert len(used)==n
        walk_only={t[i+j] for i in range(k*4,len(t),4) for j in range(3)}
        ys=[p[i*3+1] for i in walk_only]
        assert max(ys)>=2900, "missing first-person enclosure"
        if l>1: assert min(ys)<-2800, "missing descending stair flight"
        else: assert min(ys)>-1000, "impossible below-ground flight"
        total+=m
        print(f"{l}F: {n} vertices, {k}/{end}/{m} cutaway/exterior/walk triangles")
    assert total<18000, "total triangle budget"
    print(f"All floors: {len(raw)} B raw; {len(gzip.compress(raw,mtime=0))} B gzip; {total} triangles.")

if __name__=="__main__":
    validate(Path(sys.argv[1] if len(sys.argv)>1 else "public/office-blender-model.json"))
