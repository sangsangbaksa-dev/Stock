import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

test('terminal rejects damaged UTF-8 source evidence rather than silently replacing its label',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'paper-replay-bytes-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=join(folder,'capture.json');
  const bytes=Buffer.from(JSON.stringify({source:'source-marker',initialKrw:10000000,feeBps:0,slippageBps:0,
    sellTaxBps:{},participationBps:100,snapshots:[{observedAt:'2026-12-01T08:45:00+09:00',
    universeAsOf:'2026-12-01T08:30:00+09:00',holdings:[]}],
    frames:[{at:'2026-12-01T09:00:00+09:00',closeAt:'2026-12-01T09:30:00+09:00',quotes:{}}]}));
  const cli=fileURLToPath(new URL('../scripts/krx-replay.mjs',import.meta.url));
  const run=()=>spawnSync(process.execPath,[cli,file],{encoding:'utf8'});
  await writeFile(file,bytes);
  assert.equal(run().status,0);
  bytes[bytes.indexOf('source-marker')]=0xff;
  await writeFile(file,bytes);
  const result=run();
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/UTF-8/);
});
