import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'krx-cli-message-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(join(dir,'kr','decisions'),{recursive:true});
  const file=async(name,text)=>{await writeFile(join(dir,name),text);return join(dir,name);};
  const run=(script,...args)=>{
    const child=spawnSync(process.execPath,[join(root,'scripts',script),...args],{encoding:'utf8',timeout:20000,env:{...process.env,MARKET_DESK_DIR:dir}});
    assert.ifError(child.error);
    assert.equal(child.status,1,child.stdout+child.stderr);
    assert.doesNotMatch(child.stderr,/ENOENT|EISDIR|Unexpected|Cannot read|Invalid time|\n\s+at |is not valid JSON/,script+' '+args.join(' '));
    return child.stderr;
  };
  return {dir,file,run};
}
const commands=[
  ['krx-audit.mjs',f=>[f]],['krx-replay.mjs',f=>[f]],['krx-fallback.mjs',f=>[f]],['krx-strategy-research.mjs',f=>[f]],
  ['krx-flow-events.mjs',f=>[f]],['krx-edge-lab.mjs',f=>[f]],['krx-alpha-decay.mjs',f=>[f,'2026-12-01']],
  ['krx-quant-benchmark.mjs',f=>[f,'005930,000660','2']],['desktop-check.mjs',f=>['--claim-fable','full',f]],
  ['desktop-check.mjs',f=>['--start-urgent','1',f]],['desktop-check.mjs',f=>['--validate',f,f]],
];

test('missing and malformed files name the problem without a raw system error or stack',async t=>{
  const {dir,file,run}=await fixture(t);
  const broken=await file('broken.json','{"version":1,}');
  for(const [script,args] of commands) {
    assert.match(run(script,...args(join(dir,'없는파일.json'))),/파일을 찾지 못했어요: 없는파일\.json/,script);
    assert.match(run(script,...args(broken)),/JSON/,script);
    assert.match(run(script,...args(dir)),/파일|JSON/,script);
  }
});

test('a wrong file or swapped order tells the user which file belongs where',async t=>{
  const {file,run}=await fixture(t);
  const result=await file('market-desk-result.json','{"market":"KRX","rows":[]}');
  for(const args of [['--validate',result,result],['--claim-fable','full',result],['--start-urgent','1',result]])
    assert.match(run('desktop-check.mjs',...args),/점검 파일/,args[0]);
});

test('a damaged ledger record is named by kr:audit',async t=>{
  const {file,run}=await fixture(t);
  await file(join('kr','decisions','2026-12-24T01-00-00.000Z.json'),'{');
  assert.match(run('krx-audit.mjs'),/2026-12-24T01-00-00\.000Z\.json/);
});

test('percent signs in kr:usage get a corrected example and nothing is saved',async t=>{
  const {run}=await fixture(t);
  assert.match(run('krx-check.mjs','usage','42%','31%','12%'),/% 없이.*kr:usage -- 42 31 12/);
});
