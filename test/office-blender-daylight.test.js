import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {packOfficeStaticFloors} from '../public/office-blender-gpu.js';

test('static floor wash has warm window light, shared-corner continuity and unattenuated lamps',()=>{
  // Supplied in millimetres; a Y-up quad spanning the west and east edges.
  const positions=[-7000,0,-1000,-7000,0,1000,7000,0,1000,7000,0,-1000];
  const triangles=[0,1,2,0,0,2,3,0,0,1,2,1];
  const model={schema:1,kind:'market-desk-blender-mesh',unitsPerMetre:1000,palette:['#c8c8c8','#FFF0C0'],
    floors:[1,2,3].map(level=>({level,positions,triangles}))};
  const packed=packOfficeStaticFloors(model),first=packed.get(1);
  const color=i=>Array.from(first.bytes.subarray(i*16+12,i*16+16));
  // The first and second vertices are on the glazed side. Compare positions
  // with the same depth so only west glazing affects this assertion.
  const west=color(1),east=color(2);
  assert.ok(west[0]-east[0]>=18);assert.ok(west[1]-east[1]>=13);
  assert.ok(west[0]-east[0]>west[2]-east[2]);
  assert.deepEqual(color(0),color(3));assert.deepEqual(color(2),color(4));
  for(let i=6;i<9;i++)assert.deepEqual(color(i),[255,240,192,255]);
  assert.deepEqual(first.bytes,packed.get(2).bytes);
});

test('office daylight stays inside the existing single static buffer and exact geometry budget',async()=>{
  const model=JSON.parse(await readFile(new URL('../public/office-blender-model.json',import.meta.url),'utf8'));
  const packed=packOfficeStaticFloors(model);
  for(const source of model.floors){
    const {bytes,count,cut,exteriorEnd}=packed.get(source.level);
    assert.equal(count,source.triangles.length/4*3);assert.equal(bytes.byteLength,count*16);
    assert.equal(cut,source.interiorTriangleStart*3);assert.equal(exteriorEnd,source.exteriorTriangleEnd*3);
  }
});
