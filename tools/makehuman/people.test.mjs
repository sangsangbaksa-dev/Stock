import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {createOfficePeople,loadOfficePeople} from '../../public/office-makehuman.js';

const file=new URL('../../public/office-makehuman-people.json',import.meta.url);
const raw=fs.readFileSync(file),model=JSON.parse(raw),mk=()=>structuredClone(model);
function sample(api,props={}){const fs=[];const h=api.poseActor(fs,{x:1,z:2,index:0,...props});return {fs,h};}
test('pinned real MakeHuman export: bounded, baked once, no texture/remote URI',()=>{
  assert.equal(createHash('sha256').update(raw).digest('hex'),'cd8e4fe8152a98de3c7c318c11f289b86fe5ef5869da4108a706cf6c713b935f');
  assert(raw.length<=64*1024);assert.equal(model.source.tool,'MakeHuman 1.3.0 standalone core');
  assert.equal(model.source.meshBake,'Blender 4.3.2');assert(!/https?:|data:|<script/i.test(raw));
  assert.deepEqual(Object.keys(model.poses),['stand','sit','walkA','walkB']);
  assert.equal(model.materials.length,994);assert.equal(model.poses.stand.length/3,653);
  assert(model.arm.some(x=>x===7)&&model.arm.some(x=>x===-7));
});
test('all 13 seated actors have bounded geometry; placement is stable and faces −Z',()=>{
  const api=createOfficePeople(model),counts=new Set();for(let index=0;index<13;index++){
    const {fs,h}=sample(api,{index});counts.add(fs.length);
    assert(fs.length>=400&&fs.length<=1000);assert(h.y>1.53&&h.y<1.60);
    const verts=fs.flatMap(f=>f.vertices);assert(Math.min(...verts.map(p=>p[1]))<.002);
    assert(Math.min(...verts.map(p=>p[2]))<1.40);assert(h.z<2);
    assert(fs.every(f=>f.vertices.length===3&&f.vertices.flat().every(Number.isFinite)&&/^rgb\(\d+,\d+,\d+\)$/.test(f.color)));
  }assert.equal(counts.size,4);
});
test('camera, elapsed clock alone, failed session, and reduced motion never manufacture new geometry',()=>{
  const api=createOfficePeople(model);
  const a=sample(api),b=sample(api,{elapsed:12000,motion:true,status:'idle'}),c=sample(api,{elapsed:2000,motion:true,status:'stale'});
  assert.equal(a.fs[0],b.fs[0]);assert.equal(a.fs[0],c.fs[0]);
  const r=sample(api,{motion:false,elapsed:1,status:'working'}),r2=sample(api,{motion:false,elapsed:800,status:'working'});
  assert.equal(r.fs[0],r2.fs[0]);assert.deepEqual(r.h,r2.h);
  const a2=sample(api,{x:3,z:-1});assert(Math.abs(a2.h.x-a.h.x-2)<1e-6);assert(Math.abs(a2.h.z-a.h.z+3)<1e-6);
});
test('real working hand animation is local to forearms; full walking returns to desk',()=>{
  const api=createOfficePeople(model);
  const a=sample(api,{status:'working',elapsed:5,motion:true}),b=sample(api,{status:'working',elapsed:125,motion:true});
  assert.deepEqual(a.h,b.h);assert.notDeepEqual(a.fs,b.fs);
  const v=a.fs.flatMap(p=>p.vertices),v2=b.fs.flatMap(p=>p.vertices);
  const moved=v.filter((p,i)=>p.some((x,k)=>Math.abs(x-v2[i][k])>1e-5));
  assert(moved.length>0&&moved.length<v.length/2);
  const walk=sample(api,{status:'walking',elapsed:0,motion:true}),end=sample(api,{status:'walking',elapsed:1300,motion:true});
  assert(walk.h.x>end.h.x+.75);assert(walk.h.z>end.h.z+.95);
});
test('faulted/foreign geometry is rejected and bad input cannot drive scene coordinates',()=>{
  for(const alter of [m=>m.source.revision='bad',m=>m.poses.sit[0]=1e8,m=>m.arm[1]=8,m=>m.indices[1]=9999,m=>m.materials[0]=-1,m=>m.optionalRanges[0][1]=10000,m=>m.palettes[0].skin='url(www.example.com)']){
    const m=mk();alter(m);assert.throws(()=>createOfficePeople(m));
  }
  assert.throws(()=>sample(createOfficePeople(model),{x:NaN}));
});
test('loader is fixed to one local JSON, omits credentials, does not follow redirects and bounds streamed bytes',async t=>{
  const stub=async (body,headers,expected=true)=>{
    let req;const f=t.mock.method(globalThis,'fetch',(url,init)=>{req={url,init};return new Response(body,{headers});});
    try{
      const ac=new AbortController();if(expected)assert.equal(typeof(await loadOfficePeople(ac.signal)).poseActor,'function');
      else await assert.rejects(loadOfficePeople(ac.signal));
      assert.equal(req.url.pathname.split('/').at(-1),'office-makehuman-people.json');assert.equal(req.init.credentials,'omit');assert.equal(req.init.redirect,'error');assert.equal(req.init.signal,ac.signal);
    }finally{f.mock.restore();}
  };
  await stub(raw,{'content-type':'application/json'});await stub(raw,{'content-type':'text/html'},false);
  await stub(new Uint8Array(66000),{'content-type':'application/json'},false);
  await stub(raw,{'content-type':'application/json','content-length':'100000'},false);
});
const restFrame=(over={})=>({cosmetic:true,kind:'look',xOffset:0,zOffset:0,headYaw:.30,headTilt:0,stretch:0,rise:0,liftY:0,...over});
test('labelled look and stretch affect only head/forearms; feet and hit target never drift',()=>{
  const api=createOfficePeople(model);const idle={status:'idle',motion:true,index:2};
  const base=sample(api,idle),turn=sample(api,{...idle,cosmetic:restFrame()}),
    stretch=sample(api,{...idle,cosmetic:restFrame({kind:'stretch',headYaw:.06,headTilt:.08,stretch:.13})});
  const flat=o=>o.fs.flatMap(f=>f.vertices),a=flat(base),b=flat(turn),c=flat(stretch);
  let head=0,arms=0;
  for(let i=0;i<a.length;i++){
    if(a[i].some((n,j)=>Math.abs(n-b[i][j])>1e-6)){assert(a[i][1]>1.25);head++;}
    if(a[i][1]<1.20&&a[i].some((n,j)=>Math.abs(n-c[i][j])>1e-6)){assert(a[i][1]>.78);arms++;}
    if(a[i][1]<.69){assert.deepEqual(b[i],a[i]);assert.deepEqual(c[i],a[i]);}
  }
  assert(head>50&&head<a.length/2);assert(arms>25);
  assert.deepEqual(turn.h,base.h);assert.deepEqual(stretch.h,base.h);
});
test('unlabelled, paused, malformed and non-idle states never inherit optional rest geometry',()=>{
  const api=createOfficePeople(model),rf=restFrame();
  for(const props of [{status:'idle',motion:false},...['stale','stopped','working','talking','walking'].map(status=>({status,motion:true})),{status:'idle',motion:true,travel:.5}]){
    const on=sample(api,{...props,cosmetic:rf}),off=sample(api,props);assert.equal(on.fs[0],off.fs[0]);
  }
  for(const cosmetic of [null,{...rf,cosmetic:false},{...rf,xOffset:1},{...rf,headYaw:Infinity},{...rf,rise:NaN},{...rf,kind:'working'}]){
    const off=sample(api,{motion:true}),on=sample(api,{motion:true,cosmetic});assert.equal(on.fs[0],off.fs[0]);
  }
  const a=sample(api,{motion:true,cosmetic:restFrame({headYaw:.25})}),b=sample(api,{motion:true,cosmetic:restFrame({headYaw:.247})});
  assert.equal(a.fs[0],b.fs[0]);
});
test('working contact reaches the real key and mouse footprints without hand clipping; idle is neutral',()=>{
  const api=createOfficePeople(model),contact=(status,motion,time)=>{
    const {fs}=sample(api,{x:0,z:.85,index:3,status,motion,elapsed:time});
    const v=new Map();for(let i=0;i<fs.length;i++)if(model.slots[model.materials[i]]==='skin')
      fs[i].vertices.forEach((p,k)=>v.set(model.indices[3*i+k],p));
    return [7,-7].map((arm,j)=>{
      const surface=j?1.098:1.095;
      const area=[...v].filter(([idx,[x,,z]])=>model.arm[idx]===arm&&(j?((x-.40)/.065)**2+((z-.25)/.10)**2<=1:Math.abs(x+.21)<=.36&&Math.abs(z-.24)<=.115)).map(([,p])=>p[1]-surface);
      return {over:area.length,near:area.filter(y=>y>=-.002&&y<=.016).length,penetrating:area.filter(y=>y<-.002).length,
        min:area.length?Math.min(...area):Infinity};
    });
  };
  // Tests use the authored desk/keyboard/mouse dimensions from tools/blender/build_office.py.
  for(const motion of [false,true])for(const t of [0,147,500,1200]){
    const c=contact('working',motion,t);
    for(const v of c){assert(v.over>=12);assert(v.near>=5);assert.equal(v.penetrating,0);assert(v.min>=-.002&&v.min<=.006);}
    if(!motion||t===147)assert(c.every(v=>v.min<.001)); // contact phase within 1 mm of both surfaces
  }
  for(const state of ['idle','stale','stopped'])assert.deepEqual(contact(state,true,147).map(v=>v.near),[0,0]);
});
