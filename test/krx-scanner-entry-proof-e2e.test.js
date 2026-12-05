import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateRawSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {makeKrxPaperWeekEntryProof,readKrxPaperWeekEntryProof} from '../lib/krx-paper-week-entry-proof.js';

import {validateKrxEntryEligibility} from '../lib/krx-universe.js';
const day='2026-12-04',at='2026-12-04T00:32:00.000Z',before=new Date('2026-12-04T06:40:00Z');
const defs={
  KOSPI:[288,41,60,81,22,32,29],KOSDAQ:[282,36,55,76,18,27,24,30],KONEX:[245,2,21,42],
};
const entries={KOSPI:[['900001','ST','0','00'],['900002','ST','1','00'],['900003','ST','0','00','Y']],
  KOSDAQ:[['800001','ST','0','02']],KONEX:[['70000A','KN','0','00']]};
function master(board){
  const [width,price,halt,volume,etp,heat,spac,caution]=defs[board];
  const bytes=Buffer.concat(entries[board].map(([symbol,group,product,warning,runUp='N'])=>{
    const row=Buffer.alloc(width,32);row.write(symbol);row.write('FIXTURE '+symbol,21);
    const field=(offset,x)=>row.write(x,61+offset);
    field(({KOSPI:160,KOSDAQ:155,KONEX:121})[board],runUp);field(0,group);field(price,'000010000');field(volume,'000000100000');field(halt,'NNN'+warning+'NN');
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

for(const closeConflict of [false,true])test(closeConflict?
  'real offline scanner quarantines a fresh master candidate with contradictory Naver close aliases and keeps an independent stock':
  'real offline scanner CLI builds a cash-stock reference, KIS-risk rows stay monitored but cannot be added even by rehashing',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'krx-scan-entry-e2e-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=join(dir,'kr');await mkdir(root);
  for(const board of Object.keys(entries))await writeFile(join(dir,board.toLowerCase()+'.zip'),master(board));
  const json=(name,value)=>writeFile(join(root,name),JSON.stringify(value));
  await json('feed-access.json',{version:1,provider:'naver-stock',scope:'automated-quotes-and-news-analysis',
    authorizationRef:'SYNTHETIC-NO-NETWORK',validThrough:day,claudeUseApproved:false});
  // Pre-existing risky holdings are still inspected; they are ineligible for fresh paper positions.
  await json('positions.json',{'900002':800,'800001':800,'900003':800});await json('costs.json',{default:20});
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
        if(${closeConflict}&&p==='/chart/domestic/item/900001/minute30'){
          return Response.json([intraday[0],{...intraday[1],closePrice:9900}]);
        }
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
  const expected=join(root,day,'0030Z.json'),receipt=JSON.parse(child.stdout);assert.equal(receipt.file,expected);
  const bytes=await readFile(expected),p=JSON.parse(bytes);
  assert.equal(receipt.mode,'full');
  assert.equal(receipt.packetSha256,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(Object.hasOwn(p,'packetSha256'),false);
  const duplicate=spawnSync(process.execPath,[script,'check'],{cwd:dir,encoding:'utf8',timeout:10000,
    env:{PATH:process.env.PATH,MARKET_DESK_DIR:dir,NODE_OPTIONS:'--import='+pathToFileURL(preload).href}});
  assert.ifError(duplicate.error);assert.equal(duplicate.status,0,duplicate.stderr);
  const duplicateReceipt=JSON.parse(duplicate.stdout);assert.equal(duplicateReceipt.mode,'duplicate');
  assert.equal(Object.hasOwn(duplicateReceipt,'packetSha256'),false);
  assert.deepEqual(p.draft.rows.map(r=>r.symbol).sort(),['70000A','800001','900001','900002','900003']);
  assert.match(p.entryEligibility['800001'].block,/시장경보/);assert.match(p.entryEligibility['900002'].block,/상장지수/);
  assert.match(p.entryEligibility['900003'].block,/이상급등/);
  const existing=p.draft.rows.find(r=>r.symbol==='900003');
  assert.equal(existing.currentBps,800);
  assert.doesNotThrow(()=>validateKrxEntryEligibility(p,{rows:[{...existing,targetBps:600}]}));
  assert.throws(()=>validateKrxEntryEligibility(p,{rows:[{...existing,targetBps:900}]}));
  const snap=p.paperReplaySnapshot,ref=snap.holdings.map(r=>r.symbol).sort();
  assert.deepEqual(ref,closeConflict?['70000A']:['70000A','900001']);
  if(closeConflict){
    assert.match(p.issues.find(row=>row.symbol==='900001')?.issue,/장중 시세 종가 필드 불일치/);
    assert.equal(p.draft.rows.find(row=>row.symbol==='900001').quoteAt,null);
    assert.equal(p.draft.rows.find(row=>row.symbol==='70000A').quoteAt,'2026-12-04T00:30:00.000Z');
  }
  const proof=makeKrxPaperWeekEntryProof({day,snapshot:snap,packetBytes:bytes,notAfter:before});
  const bound=await readKrxPaperWeekEntryProof(root,{day,snapshot:snap,proof,notAfter:before});
  assert.deepEqual(bound.symbols,snap.holdings.map(r=>r.symbol));
  for(const symbol of ['800001','900002','900003',...(closeConflict?['900001']:[])]){
    const forged=structuredClone(p),row=forged.draft.rows.find(r=>r.symbol===symbol);
    forged.paperBasket.holdings[0]={...forged.paperBasket.holdings[0],symbol,sector:row.sector};
    forged.paperReplaySnapshot.holdings[0]={...forged.paperReplaySnapshot.holdings[0],symbol,sector:row.sector};
    assert.throws(()=>makeKrxPaperWeekEntryProof({day,snapshot:forged.paperReplaySnapshot,
      packetBytes:Buffer.from(JSON.stringify(forged)),notAfter:before}),/unverified-direct-equity/);
  }
  const trace=await readFile(join(dir,'mock.log'),'utf8');
  assert.equal(trace.trim().split('\n').length,19); // benchmark + 3 listing boards + 3 feeds × 5 securities
  assert.doesNotMatch(trace,/oauth|trading\/order|balance|claude/);
});
