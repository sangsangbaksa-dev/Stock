import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateRawSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,writeFile,link,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {makeKrxPaperWeekEntryProof} from '../lib/krx-paper-week-entry-proof.js';

import {runKrxPaperWeek} from '../lib/krx-paper-week.js';
import {validateKrxCoverageDayReceipt} from '../lib/krx-paper-coverage-day.js';
import {krxSessionWindow} from '../lib/krx-feed.js';
const day='2026-12-04',at='2026-12-04T00:32:00.000Z',before=new Date('2026-12-04T06:40:00Z');
const defs={
  KOSPI:[288,41,60,81,22,32,29],KOSDAQ:[282,36,55,76,18,27,24,30],KONEX:[245,2,21,42],
};
const entries={KOSPI:[['900001','ST','0','00'],['900002','ST','1','00']],
  KOSDAQ:[['800001','ST','0','02']],KONEX:[['70000A','KN','0','00']]};
function master(board){
  const [width,price,halt,volume,etp,heat,spac,caution]=defs[board];
  const bytes=Buffer.concat(entries[board].map(([symbol,group,product,warning])=>{
    const row=Buffer.alloc(width,32);row.write(symbol);row.write('FIXTURE '+symbol,21);
    const field=(offset,x)=>row.write(x,61+offset);
    field(({KOSPI:160,KOSDAQ:155,KONEX:121})[board],'N');field(0,group);field(price,'000010000');field(volume,'000000100000');field(halt,'NNN'+warning+'NN');
    if(board!=='KONEX'){
      field(16,'N');field(etp,product);field(heat,'0');field(spac,'N');if(caution)field(caution,'N');
    }
    return Buffer.concat([row,Buffer.from('\r\n')]);
  }));
  const filename=Buffer.from(board.toLowerCase()+'_code.mst'),compressed=deflateRawSync(bytes),h=Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(8,8);h.writeUInt16LE((46<<9)|(12<<5)|4,12);
  h.writeUInt32LE(crc32(bytes),14);h.writeUInt32LE(compressed.length,18);h.writeUInt32LE(bytes.length,22);
  h.writeUInt16LE(filename.length,26);return Buffer.concat([h,filename,compressed]);
}

async function originalScanner(t){
  const dir=await mkdtemp(join(tmpdir(),'krx-scan-entry-e2e-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=join(dir,'kr');await mkdir(root);
  for(const board of Object.keys(entries))await writeFile(join(dir,board.toLowerCase()+'.zip'),master(board));
  const json=(name,value)=>writeFile(join(root,name),JSON.stringify(value));
  await json('feed-access.json',{version:1,provider:'naver-stock',scope:'automated-quotes-and-news-analysis',
    authorizationRef:'SYNTHETIC-NO-NETWORK',validThrough:day,claudeUseApproved:false});
  // Pre-existing risky holdings are still inspected; they are ineligible for fresh paper positions.
  await json('positions.json',{'900002':800,'800001':800});await json('costs.json',{default:20});
  await json('kind-industries.json',{day,checkedAt:at,bySymbol:Object.fromEntries(Object.entries(entries)
    .flatMap(([market,rows])=>rows.map(([symbol])=>[symbol,{market,industry:'산업'+symbol}])) )});
  const preload=join(dir,'fixture-feeds.mjs');
  await writeFile(preload,`
    import {readFile,appendFile} from 'node:fs/promises';
    import {join} from 'node:path';
    const RealDate=globalThis.Date,instant='${at}',sandbox=process.env.MARKET_DESK_DIR;
    globalThis.Date=class extends RealDate{
      constructor(...a){super(...(a.length?a:[instant]));}static now(){return RealDate.parse(instant);}
    };
    const bar={openPrice:10000,highPrice:10200,lowPrice:9900,currentPrice:10050,accumulatedTradingVolume:100000};
    const history=[];for(let t=RealDate.parse('2026-12-03T00:00:00Z');history.length<25;t-=86400000){
      const d=new RealDate(t);if(![0,6].includes(d.getUTCDay()))history.unshift({...bar,localDate:d.toISOString().slice(0,10).replaceAll('-','')});
    }
    const intraday=[{...bar,localDateTime:'202612031500'},{...bar,localDateTime:'202612040900'}];
    globalThis.fetch=async arg=>{
      const u=new URL(arg),p=u.pathname;
      await appendFile(join(sandbox,'mock.log'),u.hostname+' '+p+'\\n');
      if(u.hostname==='new.real.download.dws.co.kr'){
        const b=p.match(/^\\/common\\/master\\/(kospi|kosdaq|konex)_code\\.mst\\.zip$/)?.[1];
        if(b)return new Response(await readFile(join(sandbox,b+'.zip')));
      }
      if(u.hostname==='api.stock.naver.com'){
        if(p==='/chart/domestic/index/KOSPI/minute30'||/^\\/chart\\/domestic\\/item\\/[0-9A-Z]{6}\\/minute30$/.test(p))return Response.json(intraday);
        if(/^\\/chart\\/domestic\\/item\\/[0-9A-Z]{6}\\/day$/.test(p))return Response.json(history);
        if(/^\\/news\\/stock\\/[0-9A-Z]{6}$/.test(p))return Response.json([]);
      }
      throw Error('Unexpected request against fixture transport, never use network');
    };
  `);
  const script=fileURLToPath(new URL('../scripts/krx-check.mjs',import.meta.url));
  const child=spawnSync(process.execPath,[script,'check'],{cwd:dir,encoding:'utf8',timeout:10000,
    env:{PATH:process.env.PATH,MARKET_DESK_DIR:dir,NODE_OPTIONS:'--import='+pathToFileURL(preload).href}});
  assert.ifError(child.error);assert.equal(child.status,0,child.stderr);
  const expected=join(root,day,'0030Z.json');assert.equal(JSON.parse(child.stdout).file,expected);
  const bytes=await readFile(expected),p=JSON.parse(bytes);
  assert.deepEqual(p.draft.rows.map(r=>r.symbol).sort(),['70000A','800001','900001','900002']);
  assert.match(p.entryEligibility['800001'].block,/시장경보/);assert.match(p.entryEligibility['900002'].block,/상장지수/);
  const snap=p.paperReplaySnapshot;assert.deepEqual(snap.holdings.map(r=>r.symbol).sort(),['70000A','900001']);
  const proof=makeKrxPaperWeekEntryProof({day,snapshot:snap,packetBytes:bytes,notAfter:before});
  const trace=await readFile(join(dir,'mock.log'),'utf8');assert.equal(trace.trim().split('\n').length,16);
  return {root,p,proof,bytes};
}
const week=['2026-11-30','2026-12-01','2026-12-02','2026-12-03',day];
const utc=(d,m)=>new Date(Date.parse(d+'T00:00:00Z')+m*60000).toISOString();
const plan=id=>({version:1,kind:'krx-paper-week-plan',weekId:id,calendar:Object.fromEntries(week.map(d=>[d,{open:'09:00',close:'15:30'}])),
  expiresAt:'2026-12-05T00:00:00.000Z',evidenceDirectory:'day-evidence'});
const after=new Date(utc(day,400));
function natural(d,snapshot,proof){
 const closePrices=Object.fromEntries(snapshot.holdings.map((r,i)=>[r.symbol,1000+i]));
 return {version:1,kind:'krx-paper-coverage-day',day:d,recordedAt:utc(d,391),snapshots:[snapshot],entryProofs:[proof],
   frames:Array.from({length:13},(_,j)=>({at:utc(d,j*30),closeAt:utc(d,(j+1)*30),closePrices}))};
}
const metrics=(root,id)=>join(root,'paper-weeks',id,'paper-week-metrics.json');
async function noMoney(root,id){await assert.rejects(readFile(metrics(root,id)),{code:'ENOENT'});}
test('ordinary genuine scanner packet at 09:32 cannot prove the missing earlier roster; no reading future-day evidence and no metrics',async t=>{
 const {root,p,proof,bytes}=await originalScanner(t),dir=join(root,'day-evidence');await mkdir(dir);
 const initial='scanner-source';
 assert.equal(krxSessionWindow(new Date(utc(day,29))),null);
 assert.ok(krxSessionWindow(new Date(utc(day,32))));
 assert.equal(p.paperReplaySnapshot.observedAt,utc(day,32));
 await writeFile(join(dir,day+'.json'),JSON.stringify(natural(day,p.paperReplaySnapshot,proof)));
 let reads=0;
 const early=await runKrxPaperWeek(root,plan(initial),{now:new Date(utc(week[0],389)),read:async()=>{reads++;throw Error('premature evidence access');}});
 assert.equal(reads,0);assert.deepEqual(early.days.map(x=>x.state),Array(5).fill('waiting'));
 const r=await runKrxPaperWeek(root,plan(initial),{now:after});
 assert.equal(r.days.at(-1).state,'rejected');assert.equal(r.days.at(-1).reasonCode,'incomplete-session-evidence');
 assert.equal(r.verifiedDays,0);await noMoney(root,initial);
 // The first authentic scan at 09:32 can cover 12 later closing labels, not a
 // fictitious 09:00 opening roster. Its exact observation time remains unchanged.
 const observed=natural(day,p.paperReplaySnapshot,proof);observed.window='observed-session';observed.frames.shift();
 const result=validateKrxCoverageDayReceipt(observed,{day,session:plan(initial).calendar[day],
   asOf:after,deadline:plan(initial).expiresAt,entryPacketBytes:[bytes]});
 assert.equal(result.coverageWindow,'observed-session');assert.equal(result.omittedOpeningFrames,1);
 assert.equal(result.checkedFrames,12);assert.equal(result.executionVerified,false);assert.equal(result.profitLossVerified,false);
 assert.equal(observed.snapshots[0].observedAt,utc(day,32));
 await writeFile(join(dir,day+'.json'),JSON.stringify(observed));
 const partial=await runKrxPaperWeek(root,plan(initial),{now:after});
 assert.equal(partial.days.at(-1).state,'coverage-only');
 assert.equal(partial.days.at(-1).reasonCode,'observed-window-only');
 assert.equal(partial.verifiedDays,0);assert.equal(partial.comparisonState,'pending');await noMoney(root,initial);
});
test('separate hypothetical opening-source packets can cover all five local close-only inputs; no strategy/metrics, tamper and alias fail closed',async t=>{
 const {root,p}=await originalScanner(t),dir=join(root,'day-evidence');await mkdir(dir);
 // Pure fixtures, NOT records produced at the open by the ordinary scanner. Scoped to
 // positive input validator testing, not evidence that an opening source currently exists.
 for(const d of week){
   const synthetic=structuredClone(p),entry=utc(d,2);
   synthetic.draft.checkedAt=entry;
   for(const r of synthetic.draft.rows)r.quoteAt=utc(d,0);
   for(const r of Object.values(synthetic.entryEligibility))r.day=d;
   for(const k of Object.keys(synthetic.universe.dates))synthetic.universe.dates[k]=d;
   synthetic.paperReplaySnapshot.observedAt=utc(d,3);synthetic.paperReplaySnapshot.universeAsOf=utc(d,2.5);
   const bytes=Buffer.from(JSON.stringify(synthetic)+'\n'),snap=synthetic.paperReplaySnapshot;
   const proof=makeKrxPaperWeekEntryProof({day:d,snapshot:snap,packetBytes:bytes,notAfter:new Date(utc(d,391))});
   await mkdir(join(root,d),{recursive:true});await writeFile(join(root,d,'0000Z.json'),bytes);
   await writeFile(join(dir,d+'.json'),JSON.stringify(natural(d,snap,proof)));
 }
 const id='hypothetical-early-source',status=await runKrxPaperWeek(root,plan(id),{now:after});
 assert.equal(status.state,'waiting');assert.equal(status.verifiedDays,0);assert.equal(status.comparisonState,'pending');
 assert.ok(status.days.every(r=>r.state==='coverage-only'&&r.reasonCode==='execution-evidence-unverified'));
 await noMoney(root,id);
 const changed=join(root,week[0],'0000Z.json');await writeFile(changed,Buffer.concat([await readFile(changed),Buffer.from(' ')]));
 const aliased=join(root,week[1],'0000Z.json'),copy=join(root,week[1],'test-only-link.json');
 await link(aliased,copy);
 const altered=await runKrxPaperWeek(root,plan(id),{now:after});
 assert.deepEqual(altered.days.slice(0,2).map(r=>[r.state,r.reasonCode]),[['rejected','entry-eligibility-unverified'],['rejected','entry-eligibility-unverified']]);
 assert.equal(altered.verifiedDays,0);await noMoney(root,id);
 await unlink(copy);
 const expired=await runKrxPaperWeek(root,plan(id),{now:new Date(plan(id).expiresAt)});
 assert.equal(expired.state,'expired');assert.equal(expired.verifiedDays,0);await noMoney(root,id);
});
