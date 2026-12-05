import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateRawSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {makeKrxPaperWeekEntryProof} from '../lib/krx-paper-week-entry-proof.js';

import {runKrxPaperWeek} from '../lib/krx-paper-week.js';
import {createHash} from 'node:crypto';
import {assembleKrxPaperCoverageDay} from '../lib/krx-paper-coverage-assemble.js';
import {collectLocalKisCapture} from '../lib/krx-kis-capture-store.js';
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
const hash=b=>createHash('sha256').update(b).digest('hex');
const localTime=m=>new Date(Date.parse(utc(day,m))+9*3600000).toISOString().slice(11,16);
async function localStore(t,grant){
 const root=await mkdtemp(join(tmpdir(),'kis-coverage-e2e-private-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const dir=join(root,'kis-quotes');await mkdir(dir,{mode:0o700});
 const fake={version:1,provider:'kis-openapi',appKey:'fixture-key',appSecret:'fixture-secret',accessToken:'fixture-token',expiresAt:utc(day,700)};
 await writeFile(join(dir,'credential.json'),JSON.stringify(fake),{mode:0o600});await writeFile(join(dir,'authorization.json'),JSON.stringify(grant),{mode:0o600});
 return {root,dir};
}
async function storedMark(store,m,symbol,index,lastTraded=true){
 const fromLabel=localTime(m),prices=1000+index,rows=Array.from({length:30},(_,i)=>({stck_bsop_date:day.replaceAll('-',''),
     stck_cntg_hour:localTime(m+i).replace(':','')+'00',stck_oprc:String(prices+i),stck_hgpr:String(prices+i+3),stck_lwpr:String(prices+i-1),
     stck_prpr:String(prices+i+2),cntg_vol:i===29&&!lastTraded?'0':'5',unused:'mock-irrelevant-provider-value'})).reverse();
 const now=new Date(Date.parse(utc(day,m+30))+4000*(index+1));let requests=0;
 const result=await collectLocalKisCapture(store.root,{day,symbol,fromLabel},{now:()=>now,fetcher:async (url,opts)=>{
   requests++;assert.equal(opts.method,'GET');assert.equal(url.hostname,'openapi.koreainvestment.com');
   assert.equal(url.pathname,'/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice');
   assert.equal(url.searchParams.get('FID_INPUT_HOUR_1'),localTime(m+29).replace(':','')+'00');assert.equal(url.searchParams.get('FID_INPUT_ISCD'),symbol);
   return Response.json({rt_cd:'0',msg1:'provider-private-diagnostic',output2:rows});
 }});
 assert.equal(requests,1);assert.equal(result.status,'complete-label-range');
 const bytes=await readFile(join(store.dir,result.file));assert.doesNotMatch(bytes.toString(),/provider-private|mock-irrelevant|fixture-secret|fixture-token/);
 return {symbol,fromLabel,sha256:hash(bytes),bytes};
}
test('actual scanner and KIS collector code (all market transport substituted) produce a local observed-only week row, never a fill; missing, ineligible or stale final marks fail',async t=>{
 const tripwire=t.mock.method(globalThis,'fetch',()=>assert.fail('no direct market requests in integration fixture'));
 const {root,p,proof,bytes}=await originalScanner(t),symbols=p.paperReplaySnapshot.holdings.map(r=>r.symbol);
 const grant={version:1,provider:'kis-openapi',scope:'domestic-minute-local-paper-analysis',validFrom:day,validThrough:day,
    authorizationRef:'LOCAL-EXPERIMENT-FIXTURE',symbols,externalModel:false,orders:false};
 const first=await localStore(t,grant),captures=[];
 for(let m=30;m<390;m+=30)for(const [index,s] of symbols.entries())captures.push(await storedMark(first,m,s,index));
 const input={purpose:'offline-kis-close-coverage',day,session:{open:'09:00',close:'15:30'},deadline:plan('experiment').expiresAt,
    asOf:new Date(utc(day,400)),grant,scannerPackets:[{sha256:proof.packetSha256,bytes}],captures};
 const verified=assembleKrxPaperCoverageDay(input);
 assert.equal(verified.check.checkedFrames,12);assert.equal(verified.check.localCloseMarks,24);
 assert.equal(verified.check.omittedOpeningFrames,1);assert.equal(verified.receipt.window,'observed-session');
 assert.equal(verified.receipt.snapshots[0].observedAt,at);
 for(const f of verified.receipt.frames)assert.deepEqual(f.closePrices,Object.fromEntries(symbols.map((s,i)=>[s,1031+i])));
 const dir=join(root,'day-evidence');await mkdir(dir);await writeFile(join(dir,day+'.json'),JSON.stringify(verified.receipt));
 const status=await runKrxPaperWeek(root,plan('experiment'),{now:input.asOf});
 assert.equal(status.days.at(-1).reasonCode,'observed-window-only');assert.equal(status.days.at(-1).state,'coverage-only');
 assert.equal(status.verifiedDays,0);assert.equal(status.comparisonState,'pending');
 await assert.rejects(readFile(join(root,'paper-weeks','experiment','paper-week-metrics.json')),{code:'ENOENT'});
 assert.throws(()=>assembleKrxPaperCoverageDay({...input,captures:captures.slice(1)}));
 const wrong=p.draft.rows.find(x=>x.symbol==='900002');assert.ok(p.entryEligibility[wrong.symbol].block);
 const altered=structuredClone(p);altered.paperReplaySnapshot.holdings[0]={...altered.paperReplaySnapshot.holdings[0],symbol:wrong.symbol,sector:wrong.sector};
 altered.paperBasket.holdings[0]={...altered.paperBasket.holdings[0],symbol:wrong.symbol,sector:wrong.sector};
 const payload=Buffer.from(JSON.stringify(altered));
 assert.throws(()=>assembleKrxPaperCoverageDay({...input,grant:{...grant,symbols:[...symbols,wrong.symbol]},scannerPackets:[{sha256:hash(payload),bytes:payload}]}),/unverified-direct-equity-entry/);
 const alternate=await localStore(t,grant),stalled=await storedMark(alternate,30,symbols[0],0,false);
 assert.throws(()=>assembleKrxPaperCoverageDay({...input,captures:[stalled,...captures.slice(1)]}),/no-traded-terminal-label/);
 assert.equal(tripwire.mock.callCount(),0);
});
