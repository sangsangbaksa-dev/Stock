import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {access,link,mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {recoverKrxSlot} from '../lib/krx-auto-recovery.js';
import {krxReviewPolicy} from '../public/trade-case.js';
import {krxBudgetId} from '../public/krx-budget.js';
const exec=promisify(execFile),now=new Date('2026-12-04T01:03:00Z'),MiB=1024*1024;
const packet={reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,draft:{version:1,reviewPolicy:krxReviewPolicy,
  market:'KRX',state:'complete',checkedAt:'2026-12-04T01:02:00.000Z',
  rows:[{symbol:'005930',route:'skip',currentBps:0,quoteAt:'2026-12-04T01:00:00Z'}]}};
const raw=JSON.stringify(packet);
async function fixture(t){
  const work=await mkdtemp(join(tmpdir(),'krx-large-resume-'));t.after(()=>rm(work,{recursive:true,force:true}));
  const root=join(work,'kr'),dir=join(root,'2026-12-04'),file=join(dir,'0100Z.json');
  await mkdir(dir,{recursive:true});return {work,root,dir,file};
}
test('a new scheduled CLI process repairs a saved >1MiB slot locally once, never dispatching or fetching',async t=>{
  const {work,root,dir,file}=await fixture(t);
  const preload=join(work,'clock.mjs'),sent=join(work,'unexpected-fetch');
  await writeFile(preload,`
    import {writeFileSync} from 'node:fs';
    const OriginalDate=Date;
    globalThis.Date=class extends OriginalDate {constructor(...args){super(...(args.length?args:[${+now}]));} static now(){return ${+now};}};
    globalThis.fetch=async()=>{writeFileSync(${JSON.stringify(sent)},'unexpected network');throw Error('offline fixture');};
  `);
  await writeFile(file,raw.padEnd(MiB+1));
  const script=fileURLToPath(new URL('../scripts/krx-auto.mjs',import.meta.url)),env={
    PATH:'',NODE_OPTIONS:'--import='+pathToFileURL(preload).href,MARKET_DESK_DIR:work,KRX_AUTO_ENABLED:'true',
    ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot,TEMP:work,TMP:work}:{})};
  const restart=async()=>JSON.parse((await exec(process.execPath,[script],{cwd:work,env,timeout:15000})).stdout);
  const first=await restart();
  assert.equal(first.health.state,'rules');assert.equal(first.recovered,'rules');assert.equal(first.statusSaved,true);
  const rules=join(dir,'0100Z.rules.json'),saved=await readFile(rules,'utf8');
  assert.deepEqual(JSON.parse(saved).rows.map(r=>r.symbol),['005930']);
  assert.equal((await restart()).health.state,'duplicate');
  assert.equal(await readFile(rules,'utf8'),saved);
  assert.equal(JSON.parse(await readFile(join(root,'auto-status.json'),'utf8')).state,'duplicate');
  assert.ok(!(await readdir(dir)).some(name=>/claims|watch|dispatch/.test(name)));
  await assert.rejects(access(sent),{code:'ENOENT'});
});
test('8MiB raw packet ceiling is inclusive; 1MiB receipt ceiling remains independent',async t=>{
  const {root,dir,file}=await fixture(t);
  const act=async()=>(await recoverKrxSlot(root,file,now)).action;
  for(const n of [MiB,MiB+1,8*MiB]){await writeFile(file,raw.padEnd(n));assert.equal(await act(),'retry');}
  await writeFile(file,raw.padEnd(8*MiB+1));assert.equal(await act(),'blocked');
  await writeFile(file,raw);
  await writeFile(join(dir,Math.floor(+now/1800000)+'.dispatch.json'),' '.repeat(MiB+1));
  assert.equal(await act(),'rules-only');
});
test('non-original bytes, including a hard-linked packet and invalid UTF-8, never recover a model phase',async t=>{
  const {root,dir,file}=await fixture(t),act=async()=>(await recoverKrxSlot(root,file,now)).action;
  // Replacement decoding would otherwise turn this invalid byte into valid JSON text inside a name.
  const pieces=raw.replace('"route":"skip"','"name":"SPLIT","route":"skip"').split('SPLIT');
  const broken=Buffer.concat([Buffer.from(pieces[0]),Buffer.from([0xff]),Buffer.from(pieces[1])]);
  assert.doesNotThrow(()=>JSON.parse(broken.toString('utf8')));
  await writeFile(file,broken);
  assert.equal(await act(),'blocked');
  await writeFile(file,raw);await link(file,join(dir,'linked.json'));assert.equal(await act(),'blocked');
});
