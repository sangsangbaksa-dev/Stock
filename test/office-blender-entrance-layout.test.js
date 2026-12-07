import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {officeWalkable} from '../public/office-scene.js';

// Intersect the export itself, not a screenshot, palette, mesh hash, or demo fixture.
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function firstHit(floor,o,d,limit){
  let hit=Infinity;
  for(let i=0;i<floor.triangles.length;i+=4){
    const [a,b,c]=floor.triangles.slice(i,i+3).map(n=>floor.positions.slice(n*3,n*3+3).map(k=>k/1000));
    const ab=sub(b,a),ac=sub(c,a),q=cross(d,ac),denom=dot(ab,q);
    if(Math.abs(denom)<1e-9)continue;
    const from=sub(o,a),r=cross(from,ab),u=dot(from,q)/denom,v=dot(d,r)/denom,t=dot(ac,r)/denom;
    // Two-sided so that any wall or small lip counts, as it does when walking.
    if(u>=-1e-7&&v>=-1e-7&&u+v<=1+1e-7&&t>1e-6&&t<=limit)hit=Math.min(hit,t);
  }
  return hit;
}

test('the exported entrance leaves visible clearance and the office keeps street movement outside its scope',async()=>{
  const model=JSON.parse(await readFile(new URL('../public/office-blender-model.json',import.meta.url),'utf8'));
  const floor=model.floors.find(f=>f.level===1);
  assert.ok(floor,'ground-floor mesh');
  for(const x of [-.55,.28,1.11]){
    for(const y of [.18,1.06,1.75,2.09]){
      assert.equal(firstHit(floor,[x,y,4.16],[0,0,1],2.18),Infinity,`outbound aperture clear at x=${x}, y=${y}`);
    }
    // There must be outdoor geometry in view, not just the canvas background.
    const street=firstHit(floor,[x,1.56,3.92],[0,-.18,1],12);
    assert.ok(street>2.42&&Number.isFinite(street),`exterior depth visible at x=${x}`);
  }
  for(const x of [-.23,.28,.79]){
    let last;
    for(const z of [4.83,5.15,5.51,5.91,6.31,6.45]){
      const t=firstHit(floor,[x,.16,z],[0,-1,0],.35);
      assert.ok(Number.isFinite(t),`paved approach at x=${x}, z=${z}`);
      if(last!==undefined)assert.ok(Math.abs(t-last)<.055,'no substantial step crossing the threshold and apron');
      last=t;
    }
  }
  assert.equal(officeWalkable(.28,4.39,1),true,'inside the entrance');
  assert.equal(officeWalkable(.28,4.55,1),false,'no exterior free-roam');
  for(let x=.28;x<11.15;x+=.16)assert.equal(officeWalkable(x,3.72,1),true,`continuous inside aisle to the lift at x=${x}`);
  assert.equal(firstHit(floor,[.28,1.56,3.72],[1,0,0],10.63),Infinity,'scene and collision agree on an open inside aisle');
});
