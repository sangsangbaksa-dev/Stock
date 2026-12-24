import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {krxCostsHelp,krxPositionsHelp,readKrxSavedOutput} from '../lib/krx-cli-message.js';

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

test('paper-week commands say whether the plan is missing, malformed or lacks a calendar day',async t=>{
  const {dir,file,run}=await fixture(t);
  const missing=join(dir,'없는계획.json');
  assert.match(run('krx-paper-week.mjs',missing),/파일을 찾지 못했어요: 없는계획\.json/);
  assert.match(run('krx-agent-review.mjs',missing),/파일을 찾지 못했어요: 없는계획\.json/);
  const session={open:'09:00',close:'15:30'};
  const plan=days=>JSON.stringify({version:1,kind:'krx-paper-week-plan',weekId:'run-01',evidenceDirectory:'inbox',
    calendar:Object.fromEntries(days.map(day=>[day,session])),expiresAt:'2027-01-06T06:30:00.000Z'});
  assert.match(run('krx-paper-week.mjs',await file('four.json',plan(['2026-12-28','2026-12-29','2026-12-30','2027-01-04']))),/거래일 5일/);
  const bytes='fixture',sha256=createHash('sha256').update(bytes).digest('hex');
  await mkdir(join(dir,'docs'));
  await writeFile(join(dir,'docs','cal.bin'),bytes);
  const dossier=await file('dossier.json',JSON.stringify({version:1,kind:'krx-local-calendar-dossier',source:'synthetic',capturedAt:'2026-12-27T00:00:00.000Z',
    sources:[{id:'cal',publisher:'fixture',url:null,sha256,observedAt:'2026-12-27T00:00:00.000Z',coversFrom:'2026-12-27',coversThrough:'2027-01-31'}],
    days:['2026-12-28','2026-12-29','2026-12-30'].map(day=>({day,state:'open',...session,refs:['cal']}))}));
  const message=run('krx-paper-week-calendar.mjs',dossier,join(dir,'docs'),join(dir,'out'),'run-01','inbox','--fixture-as-of=2026-12-27T20:00:00.000Z');
  assert.match(message,/2026-12-31.*휴장일도.*calendar-gap:2026-12-31/);
});

test('local weight and cost files point at the wrong key or value',()=>{
  assert.match(krxPositionsHelp({5930:800}),/"5930".*005930/);
  assert.match(krxPositionsHelp({'005930':'8%'}),/"005930".*800/);
  assert.match(krxPositionsHelp({'005930':8000,'000660':8000}),/10000/);
  assert.match(krxPositionsHelp([]),/005930/);
  assert.match(krxCostsHelp({default:35,5930:40}),/"5930".*005930/);
  assert.match(krxCostsHelp({default:'0.35%'}),/"default".*35/);
  assert.equal(krxCostsHelp({default:35,'005930':40}),null);
  assert.equal(krxCostsHelp({}),null);
  assert.match(krxCostsHelp([35]),/default/);
});

test('a kr:audit result saved with a plain redirect is read, including the npm banner and Windows UTF-16',async t=>{
  const {dir,file}=await fixture(t);
  const saved='\n> kr:audit\n> node scripts/krx-audit.mjs\n\n'+JSON.stringify({version:2,market:'KRX',rounds:[]},null,2)+'\n';
  const files=[await file('utf8.json',saved),await file('utf16.json',Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from(saved,'utf16le')])),
    await file('bom.json','\uFEFF'+saved)];
  for(const path of files) {
    assert.deepEqual((await readKrxSavedOutput(path)).rounds,[]);
    const child=spawnSync(process.execPath,[join(root,'scripts','krx-alpha-decay.mjs'),path,'2026-12-01'],{encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:dir}});
    assert.equal(child.status,0,child.stderr);
  }
  // 앞의 실행 표시만 건너뛴다. 내용이 깨진 파일은 계속 거부한다.
  await assert.rejects(readKrxSavedOutput(await file('bad.json','> kr:audit\nerror {"rounds":[]}')),/JSON 형식이 아니에요: bad\.json/);
});
