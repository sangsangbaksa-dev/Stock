// Check the shipped mesh, not the editable Python source: a stale export would
// otherwise silently omit both signs, the waiting bench or the lift approach.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const model=JSON.parse(await readFile(new URL('../public/office-blender-model.json',import.meta.url),'utf8'));
function triangles(f,from=0,to=f.triangles.length/4){
  const out=[];
  for(let i=from;i<to;i++){
    const [a,b,c,k]=f.triangles.slice(i*4,i*4+4);
    out.push({ink:model.palette[k],pts:[a,b,c].map(v=>f.positions.slice(v*3,v*3+3))});
  }
  return out;
}
const inside=(p,[x0,x1,y0,y1,z0,z1])=>x0<=p[0]&&p[0]<=x1&&y0<=p[1]&&p[1]<=y1&&z0<=p[2]&&p[2]<=z1;
function count(tris,ink,box){return tris.filter(t=>t.ink===ink&&t.pts.every(p=>inside(p,box))).length;}
test('arrival and roof signs stay in the correct visibility passes, clear of walkable entrances',()=>{
  const [ground,,top]=model.floors;
  const lobby=triangles(ground,0,ground.interiorTriangleStart);
  // Wordmark strokes are separate geometry, not a single blank graphic quad.
  assert.ok(count(lobby,'#F3E7D0',[-1800,2400,1600,2100,-4353,-4353])>=70);
  // The visitor seat replaces the bank of tall comms cabinets on its old footprint.
  assert.ok(count(lobby,'#6C9981',[-4260,-2790,485,615,1660,2440])>=20);
  const roof=[-5100,100,3310,3680,4932,4932];
  assert.equal(count(triangles(top,0,top.interiorTriangleStart),'#F3E7D0',roof),0);
  assert.ok(count(triangles(top,top.interiorTriangleStart,top.exteriorTriangleEnd),'#F3E7D0',roof)>=70);
});
test('every floor gets a flush circulation inlay, without placing geometry across the doorway',()=>{
  for(const f of model.floors){
    const floor=triangles(f,0,f.interiorTriangleStart);
    assert.equal(count(floor,'#E6E1CF',[-7240,7400,16,16,3310,4090]),2);
    assert.equal(count(floor,'#C4A063',[-7240,7400,19,19,3320,3370]),2);
  }
});
