import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {link,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readKrxPaperWeekFile as read} from '../lib/krx-paper-week.js';

test('bounded local input validates exact bytes including a UTF-8 BOM before decoding',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-file-fixture-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const name=join(root,'plan.json'),raw=Buffer.from('\uFEFF{"일정":"모의"}');
  const hash=createHash('sha256').update(raw).digest('hex');
  await writeFile(name,raw);
  assert.deepEqual(await read(name,1024,hash),{'일정':'모의'});
  await assert.rejects(read(name,raw.length-1,hash),/invalid-file/);
  await assert.rejects(read(name,1024,createHash('sha256').update(raw.subarray(3)).digest('hex')),/manifest-mismatch/);
});

test('malformed UTF-8 and multi-link local evidence never become a parsed paper record',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-bounded-links-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const name=join(root,'evidence.json'),alias=join(root,'other.json');
  await writeFile(name,Buffer.concat([Buffer.from('{"x":"'),Buffer.from([0xff]),Buffer.from('"}')]));
  await assert.rejects(read(name,1024),/invalid-file/);
  await writeFile(name,'{"sample":"synthetic"}');
  await link(name,alias);
  await assert.rejects(read(alias,1024),/invalid-file/);
  await assert.rejects(read(name,1024),/invalid-file/);
  await rm(alias);
  assert.deepEqual(await read(name,1024),{sample:'synthetic'});
});
