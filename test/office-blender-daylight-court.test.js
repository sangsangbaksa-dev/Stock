// Architectural contracts against the shipped native Blender export, not the
// author's helper names or a snapshot. Rays are double-sided as in walk mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const model=JSON.parse(await readFile(new URL('../public/office-blender-model.json',import.meta.url),'utf8'));
const dot=(p,q)=>p.reduce((n,v,k)=>n+v*q[k],0);
const sub=(p,q)=>p.map((v,k)=>v-q[k]);
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
function trace(floor,pass,start,dir,limit){
  const [i0,i1]=pass==='cutaway'?[0,floor.interiorTriangleStart]:
    pass==='exterior'?[0,floor.exteriorTriangleEnd]:[0,floor.triangles.length/4];
  let found=null;
  for(let i=i0;i<i1;i++){
    const [a,b,c,k]=floor.triangles.slice(i*4,i*4+4);
    const point=v=>floor.positions.slice(v*3,v*3+3).map(c=>c/1000);
    const A=point(a),ab=sub(point(b),A),ac=sub(point(c),A),p=cross(dir,ac),d=dot(ab,p);
    if(Math.abs(d)<1e-8)continue;
    const o=sub(start,A),q=cross(o,ab),u=dot(o,p)/d,v=dot(dir,q)/d,t=dot(ac,q)/d;
    if(u<0||v<0||u+v>1||t<=0||t>limit||(found&&found.t<=t))continue;
    found={t,color:model.palette[k]};
  }
  return found;
}
test('east corridor apertures are clear through the wall in both directions on every floor',()=>{
  for(const f of model.floors){
    for(const z of [-3.65,-1.55,.55]){
      // Trace through the wall and fins, not the real stair guards beyond it.
      for(const [x,dx] of [[7.29,1],[7.55,-1]]){
        assert.equal(trace(f,'walk',[x,1.6,z],[dx,0,0],.26),null,'actual clear opening at seated/standing eye line');
        for(const y of [.73,2.64])assert.ok(trace(f,'exterior',[x,y,z],[dx,0,0],.26),'solid sill/lintel');
        assert.equal(trace(f,'walk',[x,2.32,z],[dx,0,0],.26)?.color,'#B7D3CB','high transom only');
      }
    }
    assert.equal(trace(f,'walk',[7.09,1.6,3.71],[1,0,0],.72),null,'east lobby door still open');
  }
});
test('both northlights slope toward the street without covering the cutaway, and overlook a genuinely paved service court',()=>{
  const top=model.floors[2];
  for(const x of [-4.18,.64]){
    const north=trace(top,'exterior',[x,4.55,-2.13],[0,-1,0],1.25);
    const south=trace(top,'exterior',[x,4.55,-.96],[0,-1,0],1.25);
    assert.ok(north&&south&&south.t-north.t>.40,'northlight is a raised prism, not a coloured roof sticker');
    assert.equal(trace(top,'cutaway',[x,4.55,-2.13],[0,-1,0],1.25),null,'desk overview remains unobstructed');
  }
  const ground=model.floors[0];
  for(const x of [11.33,13.17,14.1]){
    const patch=trace(ground,'exterior',[x,.35,-2.78],[0,-1,0],.65);
    assert.ok(patch&&patch.t>.39&&patch.t<.49,'east service court is connected at the same grade');
  }
});
test('upper south glass stays overhead, open to a sight line at 1.72 m, and trees keep the entrance axis clear',()=>{
  for(const f of model.floors.slice(1)){
    for(const x of [-5.93,.61,5.92]){
      assert.equal(trace(f,'walk',[x,1.72,4.39],[0,0,1],.83),null);
      assert.ok(['#B7D3CB','#91A9AD'].includes(trace(f,'exterior',[x,2.39,4.39],[0,0,1],.83)?.color));
    }
  }
  for(const x of [-.24,.28,.86])assert.equal(trace(model.floors[0],'exterior',[x,1.5,4.42],[0,0,1],2.60),null);
  for(const x of [-5.55,5.44]){
    const crown=trace(model.floors[0],'exterior',[x,3.4,6.21],[0,-1,0],3.2);
    assert.ok(crown&&crown.t<1.04,'substantial overhead canopy, not a planter-height shrub');
  }
});
test('the two formerly opaque sidelight panels let a visitor look into the reception',()=>{
  const ground=model.floors[0];
  for(const x of [.28-1.245,.28+1.245]){
    assert.equal(trace(ground,'exterior',[x,1.56,4.91],[0,0,-1],.37),null);
    assert.equal(trace(ground,'exterior',[x,2.23,4.91],[0,0,-1],.37)?.color,'#B7D3CB');
  }
});
