import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {inspectOfficePeopleAsset,officePeopleLimit} from '../lib/office-makehuman-asset.js';

const source=new URL('../public/office-makehuman-people.json',import.meta.url);
test('the one bundled people mesh has pinned MakeHuman provenance and a bounded render budget',async()=>{
  const result=inspectOfficePeopleAsset(await readFile(source));
  assert.equal(result.poseCount,4);
  assert.ok(result.triangles>=300&&result.triangles<=1000);
  assert.ok(result.colorVariants>1);
  assert.ok(result.bytes<=officePeopleLimit);
});
test('the asset guard rejects uploaded records, altered provenance, untrusted palette data and bad indices',async()=>{
  const changed=[
    m=>m.rawPrompt='private data',
    m=>m.source.revision='unknown',
    m=>m.palettes[0].path='https://example.test/private',
    m=>m.indices[0]=99999,
    m=>m.head.extra=[],
  ];
  for(const mutate of changed){
    const m=JSON.parse(await readFile(source,'utf8'));mutate(m);
    assert.throws(()=>inspectOfficePeopleAsset(Buffer.from(JSON.stringify(m))),{message:'Invalid MakeHuman office asset.'});
  }
  assert.throws(()=>inspectOfficePeopleAsset(Buffer.alloc(officePeopleLimit+1)),/Invalid MakeHuman/);
});

test('local observer serves only the bounded genuine people asset, not a substituted record',async t=>{
  const {createOfficeServer}=await import('../scripts/krx-office.mjs');
  const {mkdtemp,rm,writeFile}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {tmpdir}=await import('node:os');
  const {once}=await import('node:events');
  const folder=await mkdtemp(join(tmpdir(),'office-people-fixture-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const name='office-makehuman-people.json',mesh=await readFile(source);
  await writeFile(join(folder,name),mesh);
  const server=createOfficeServer({folder,publicDir:folder,presence:{enabled:false}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const url='http://127.0.0.1:'+server.address().port+'/'+name,res=await fetch(url);
  assert.equal(res.status,200);
  assert.match(res.headers.get('content-type'),/^application\/json/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),mesh);
  assert.equal((await fetch(url,{headers:{origin:'https://off-machine.test'}})).status,403);
  await writeFile(join(folder,name),'{"stockPositions":"do not serve"}');
  const rejected=await fetch(url);
  assert.equal(rejected.status,404);
  assert.doesNotMatch(await rejected.text(),/stockPositions/);
});
