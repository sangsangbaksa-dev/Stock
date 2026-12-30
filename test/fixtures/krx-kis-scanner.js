// Test-only offline scanner/validator chain. The scanner emits its ordinary untagged
// format, so the caller never chooses the destination and the test owns cleanup.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {crc32,deflateRawSync} from 'node:zlib';
import {prepareKrxScaleApproval,saveKrxScaleApproval} from '../../lib/krx-manual-proof.js';
import {priceOrigin} from '../../public/trade-case.js';

const defs={
  KOSPI:[288,41,60,81,22,32,29],KOSDAQ:[282,36,55,76,18,27,24,30],KONEX:[245,2,21,42],
};
export function fixtureMaster(board,rows,baseKrw=10000){
  const [width,price,halt,volume,etp,heat,spac,caution]=defs[board];
  const bytes=Buffer.concat(rows.map(([symbol,group,product,warning,runUp='N'])=>{
    const row=Buffer.alloc(width,32);row.write(symbol);row.write('FIXTURE '+symbol,21);
    const field=(offset,x)=>row.write(x,61+offset);
    field(({KOSPI:160,KOSDAQ:155,KONEX:121})[board],runUp);field(0,group);field(price,String(baseKrw).padStart(9,'0'));
    field(volume,'000000100000');field(halt,'NNN'+warning+'NN');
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

// Preloaded before each CLI. No fallback to the real fetch, including for unknown routes.
async function offlineFeeds(){
  const {readFile}=await import('node:fs/promises'),{join}=await import('node:path');
  const D=Date,instant=process.env.FIXTURE_AT;
  globalThis.Date=class extends D{
    constructor(...a){super(...(a.length?a:[instant]));}
    static now(){return D.parse(instant);}
  };
  const bar=p=>({openPrice:p,highPrice:p+100,lowPrice:p-100,currentPrice:p,accumulatedTradingVolume:100000});
  const history=[];
  for(let t=D.parse('2026-12-03T00:00:00Z');history.length<30;t-=86400000){
    const d=new D(t);
    if(![0,6].includes(d.getUTCDay()))history.unshift({...bar(70000),localDate:d.toISOString().slice(0,10).replaceAll('-','')});
  }
  const trigger=process.env.FIXTURE_TRIGGER,prior=trigger==='price'?74000:process.env.FIXTURE_SIDE==='buy'?68600:71400;
  const intraday=active=>['202612031500','202612040900','202612040930','202612041000','202612041030']
    .map((localDateTime,i)=>({...bar(active&&i===3?prior:70000),localDateTime}));
  globalThis.fetch=async url=>{
    const u=new URL(url),p=u.pathname;
    if(u.hostname==='new.real.download.dws.co.kr'){
      const board=p.match(/^\/common\/master\/(kospi|kosdaq|konex)_code\.mst\.zip$/)?.[1];
      if(board)return new Response(await readFile(join(process.env.MARKET_DESK_DIR,board+'.zip')));
    }
    if(u.hostname==='api.stock.naver.com'){
      if(p==='/chart/domestic/index/KOSPI/minute30'||/^\/chart\/domestic\/item\/[0-9A-Z]{6}\/minute30$/.test(p))
        return Response.json(intraday(p.includes('005930')));
      if(/^\/chart\/domestic\/item\/[0-9A-Z]{6}\/day$/.test(p))return Response.json(history);
      if(trigger==='news'&&p==='/news/stock/005930')return Response.json([{items:[{id:'fixture-1',datetime:'20261204101500',
        titleFull:'FIXTURE 005930 합성 공시',officeName:'합성 뉴스',mobileNewsUrl:'https://n.news.naver.com/article/fixture'}]}]);
      if(/^\/news\/stock\/[0-9A-Z]{6}$/.test(p))return Response.json([]);
    }
    throw Error('No such offline fixture route');
  };
}

const day='2026-12-04',iso=t=>day+'T'+t+'.000Z',symbol='005930';
export async function scanKisFixture(t,side='buy',{extraHolding=false,trigger=''}={}){
  assert.equal(typeof t?.after,'function');
  assert.ok(['buy','sell'].includes(side));
  assert.ok(trigger===''||side==='sell'&&['news','price'].includes(trigger));
  const root=await mkdtemp(join(tmpdir(),'stock-kis-scanner-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,'kr'),preload=join(root,'synthetic-feeds.mjs');
  const put=(path,data)=>writeFile(join(folder,path),JSON.stringify(data)+'\n');
  await mkdir(join(folder,'disclosures'),{recursive:true});
  const symbols={KOSPI:symbol,KOSDAQ:'900001',KONEX:'90000A'};
  for(const [board,code] of Object.entries(symbols)){
    const stock=[code,board==='KONEX'?'KN':'ST','0','00'];
    await writeFile(join(root,board.toLowerCase()+'.zip'),fixtureMaster(board,[stock],70000));
  }
  await writeFile(preload,'await ('+offlineFeeds.toString()+')();');
  const run=(at,script,...args)=>{
    const env={MARKET_DESK_DIR:root,FIXTURE_SIDE:side,FIXTURE_AT:iso(at),FIXTURE_TRIGGER:trigger,
      ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})};
    const file=fileURLToPath(new URL('../../scripts/'+script+'.mjs',import.meta.url));
    const child=spawnSync(process.execPath,['--import',pathToFileURL(preload).href,file,...args],
      {cwd:root,env,encoding:'utf8',timeout:10000});
    assert.ifError(child.error);assert.equal(child.status,0,child.stderr);
    return JSON.parse(child.stdout);
  };
  await put('feed-access.json',{version:1,provider:'naver-stock',scope:'automated-quotes-and-news-analysis',
    authorizationRef:'SYNTHETIC-NO-NETWORK',validThrough:day,claudeUseApproved:false});
  await put('positions.json',{...(side==='sell'?{[symbol]:800}:{}),...(extraHolding?{'900001':300}:{})});
  await put('calendar.json',{[day]:{open:'09:00',close:'15:30'}});
  await put('costs.json',{default:20});
  await put(day+'-usage.json',{checkedAt:iso('02:01:00'),sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0});
  await put('kind-industries.json',{day,checkedAt:iso('01:00:00'),bySymbol:{[symbol]:{market:'KOSPI',industry:'합성 반도체'}}});
  await put('sectors.json',{'900001':'합성 기계'});
  const filingId='20261204999999',priceId=priceOrigin(symbol);
  await put('disclosures/'+day+'.json',{version:1,source:'OpenDART',complete:true,day,checkedAt:iso('01:55:00'),
    currentMaterial:[{symbol,filingId,corpCode:'99999999',publishedDate:day,title:'합성 공시',
      url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}]});
  const scan=run('02:02:00','krx-check','check');
  assert.equal(scan.mode,'full');
  const raw=await readFile(scan.file,'utf8'),{draft}=JSON.parse(raw);
  const claim=run('02:02:20','desktop-check','--claim-daily',trigger?'urgent':'full',scan.file);
  assert.equal(claim.mode,'claimed');assert.deepEqual(claim.symbols,[symbol]);
  const {claimId}=claim,targetBps=side==='buy'?800:0;
  if(trigger)assert.equal(run('02:02:30','desktop-check','--start-urgent',claimId,scan.file).mode,'started');
  if(side==='buy'){
    const spec={claimId,symbol,minTargetBps:targetBps,maxTargetBps:targetBps,reviewNote:'합성 위험 승인'};
    await saveKrxScaleApproval(folder,prepareKrxScaleApproval(raw,spec,{...claim,claimedSymbols:claim.symbols},new Date(iso('02:02:30'))));
  }
  const review=trigger?{route:'urgent',riskReview:{role:'독립 위험',verdict:'allow',targetBps,origin:priceId,note:'합성 독립 확인'}}:{
    route:'debate',evidenceBasis:{priceId,independentId:'krx:opendart:'+filingId,support:'합성 근거'},
    votes:['증거','위험','반론'].map(voter=>({voter,action:side,origins:[priceId]}))};
  await put('proposal.json',{...draft,claimId,rows:draft.rows.map(r=>r.symbol!==symbol?r:{...r,targetBps,
    reason:'합성 판단',invalidate:'시세 변경',tradeCase:{horizonSessions:5,roundTripCostBps:20,grossEdgeBps:40,basis:'합성 비교'},
    ...review})});
  const receipt=run('02:03:00','desktop-check','--validate',join(folder,'proposal.json'),scan.file);
  assert.equal(receipt.mode,'valid');
  return {root,folder,decisionName:basename(receipt.ledger),now:new Date(iso('02:04:00')),packetFile:scan.file,claimId};
}
