import test from 'node:test';
import assert from 'node:assert/strict';
import {clipMatrix,boundedModel} from '../public/office-blender.js';

test('column-major render camera exactly follows the picking lens',()=>{
  const rows=[[2,0,-1,5],[1,3,2,-7],[0,0,-2,3],[0,1,-1,2]],p=[3,1,2,1],m=clipMatrix(rows);
  for(let r=0;r<4;r++)assert.equal(rows[r].reduce((a,x,c)=>a+x*p[c],0),p.reduce((a,x,c)=>a+x*m[c*4+r],0));
});

test('packaged export load rejects failure, bad encoding and oversize streams independent of reported length',async()=>{
  assert.deepEqual(await boundedModel(new Response('{"floors":[]}')),{floors:[]});
  await assert.rejects(()=>boundedModel(new Response('bad',{status:404})));
  await assert.rejects(()=>boundedModel(new Response('x',{headers:{'content-length':String(512*1024+1)}})),/unavailable/);
  await assert.rejects(()=>boundedModel(new Response(new Uint8Array(512*1024+1))),/oversize/);
  await assert.rejects(()=>boundedModel(new Response(Uint8Array.of(0xff))));
});
