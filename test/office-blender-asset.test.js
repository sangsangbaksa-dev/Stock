import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectOfficeBlenderAsset,officeBlenderAssetLimit} from '../lib/office-blender-asset.js';
const mesh=()=>({schema:1,kind:'market-desk-blender-mesh',unitsPerMetre:1000,palette:['#123456'],
  floors:[1,2,3].map(level=>({level,positions:[0,0,0,1000,0,0,0,1000,0],triangles:[0,1,2,0]}))});
const encode=value=>Buffer.from(JSON.stringify(value));

test('Blender mesh metadata is bounded and floor-local before publication',()=>{
  const model=mesh(),bytes=encode(model);
  assert.deepEqual(inspectOfficeBlenderAsset(bytes),{bytes:bytes.length,palette:1,
    floors:[1,2,3].map(level=>({level,vertices:3,triangles:1}))});
});
test('malformed meshes and extra data fail without revealing input contents',()=>{
  const mutate=[
    m=>m.positions='private-marker',
    m=>m.floors[0].texture='https://example.test/dont-copy',
    m=>m.floors[0].positions[1]=16001,
    m=>m.floors[0].triangles[0]=1,
    m=>m.floors[0].triangles[2]=3,
    m=>m.floors[0].triangles[3]=1,
    m=>m.floors[0].interiorTriangleStart=90,
    m=>m.floors[1].level=1,
    m=>m.palette=['not-a-color'],
    m=>m.unitsPerMetre=100,
  ];
  const expect=raw=>assert.throws(()=>inspectOfficeBlenderAsset(raw),{message:'Invalid Blender office mesh.'});
  for(const change of mutate){const input=mesh();change(input);expect(encode(input));}
  expect(Buffer.alloc(officeBlenderAssetLimit+1));expect(Buffer.from([255]));
  expect(encode(null));expect(encode([mesh()]));
});

test('canonical link guard no longer expects retired Blender assets',async()=>{
  const {canonicalFiles}=await import('../scripts/build-pages-move.mjs');
  const paths=new Map(canonicalFiles);
  for(const file of ['office-blender.js','office-blender-gpu.js','office-ambience.js','office-arrival.js','office-blender-model.json'])
    assert.equal(paths.has('/'+file),false);
});

test('loopback serves a validated mesh, not a private substituted export or other JSON',async t=>{
  const {createOfficeServer}=await import('../scripts/krx-office.mjs');
  const {mkdtemp,rm,writeFile}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {tmpdir}=await import('node:os');
  const {once}=await import('node:events');
  const folder=await mkdtemp(join(tmpdir(),'office-blender-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const server=createOfficeServer({folder,publicDir:folder});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const root='http://127.0.0.1:'+server.address().port, asset='office-blender-model.json';
  const model=mesh(),raw=encode(model);
  await writeFile(join(folder,asset),raw);
  await writeFile(join(folder,'unrelated.json'),'PRIVATE_FILE');
  for(const css of ['ds.css','mobile.css','office-command-wall.css']) {
    const content='/* office style smoke test */';
    await writeFile(join(folder,css),content);
    const stylesheet=await fetch(root+'/'+css);
    assert.equal(stylesheet.status,200);
    assert.match(stylesheet.headers.get('content-type'),/^text\/css/);
    assert.equal(await stylesheet.text(),content);
    assert.equal((await fetch(root+'/'+css,{headers:{origin:'https://untrusted.test'}})).status,403);
  }
  const response=await fetch(root+'/'+asset);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/^application\/json/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),raw);
  assert.equal((await fetch(root+'/unrelated.json')).status,404);
  assert.equal((await fetch(root+'/'+asset,{headers:{origin:'https://untrusted.test'}})).status,403);
  await writeFile(join(folder,asset),'{"account":"PRIVATE_COPIED_EXPORT"}');
  const rejected=await fetch(root+'/'+asset);
  assert.equal(rejected.status,404);
  assert.doesNotMatch(await rejected.text(),/PRIVATE_COPIED_EXPORT/);
});


test('the exterior prefix cannot escape the authored interior and walk triangle limits',()=>{
  const model=mesh(),floor=model.floors[0];
  floor.triangles=[0,1,2,0,1,0,2,0,1,2,0,0];
  floor.interiorTriangleStart=1;
  floor.exteriorTriangleEnd=2;
  assert.equal(inspectOfficeBlenderAsset(encode(model)).floors[0].triangles,3);
  for(const bad of [-1,0,1.5,4,null]){
    floor.exteriorTriangleEnd=bad;
    assert.throws(()=>inspectOfficeBlenderAsset(encode(model)),{message:'Invalid Blender office mesh.'});
  }
  floor.exteriorTriangleEnd=2;delete floor.interiorTriangleStart;
  assert.throws(()=>inspectOfficeBlenderAsset(encode(model)),{message:'Invalid Blender office mesh.'});
});
