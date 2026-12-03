import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,readdir,rmdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {calendarWindow} from '../lib/desktop-check.js';

const env=process.env;
const [resultFile,packetFile]=process.argv.slice(2);
const accountMode=env.EXECUTION_ACCOUNT || 'paper';
const host=accountMode==='live'?'https://api.alpaca.markets':'https://paper-api.alpaca.markets';
const positive=(value,label)=>{
  const number=Number(value);
  if (!Number.isFinite(number) || number<=0) throw Error(label+'에 양수를 설정하세요.');
  return number;
};
const read=async file=>JSON.parse(await readFile(file,'utf8'));

async function alpaca(origin,path,body) {
  const response=await fetch(origin+path,{
    method:body?'POST':'GET',
    headers:{'APCA-API-KEY-ID':env.EXECUTION_ALPACA_KEY,'APCA-API-SECRET-KEY':env.EXECUTION_ALPACA_SECRET,
      'content-type':'application/json'},
    body:body?JSON.stringify(body):undefined,
    signal:AbortSignal.timeout(10000)
  });
  if (!response.ok) throw Error('Alpaca '+response.status+' '+path.split('?')[0]);
  return response.json();
}

async function execute() {
  if (!resultFile || !packetFile) throw Error('사용법: node scripts/alpaca-execute.mjs 결과.json 점검.json');
  if (!['paper','live'].includes(accountMode) || !env.EXECUTION_ALPACA_KEY || !env.EXECUTION_ALPACA_SECRET) {
    throw Error('실행 계정과 Alpaca 실행 전용 키를 설정하세요.');
  }
  const submit=env.EXECUTION_SUBMIT==='true';
  const [result,packet]=await Promise.all([read(resultFile),read(packetFile)]);
  execFileSync(process.execPath,[fileURLToPath(new URL('./desktop-check.mjs',import.meta.url)),'--validate-execution',resultFile,packetFile]);
  const age=Date.now()-Date.parse(result.checkedAt);
  if (age<0 || age>20*60000 || result.state!=='complete' || !['full','urgent'].includes(packet.mode)) {
    throw Error('완료된 20분 이내 분석이 필요합니다.');
  }
  const changes=result.rows.filter(row=>row.targetBps!=null && row.targetBps!==row.currentBps);
  if (!changes.length) return {state:'hold'};
  const [account,clock,positions,open]=await Promise.all(['/v2/account','/v2/clock','/v2/positions','/v2/orders?status=open'].map(path=>alpaca(host,path)));
  if (!clock.is_open || Date.parse(clock.next_close)-Date.now()<120000 || account.status!=='ACTIVE' ||
    account.trading_blocked!==false || account.account_blocked!==false || !Array.isArray(open) || open.length ||
    !Array.isArray(positions) || positions.length!==10 || positions.some(p=>p.side!=='long' || !result.rows.some(row=>row.symbol===p.symbol))) {
    throw Error('정규장, 주문 가능한 계좌, 미체결 주문 없음, 분석과 같은 보유 10종목을 확인하세요.');
  }
  const equity=positive(account.equity,'계좌 평가액');
  let cash=Number(account.cash);
  if (!Number.isFinite(cash) || cash<0) throw Error('현금 잔액을 확인할 수 없습니다.');
  const day=calendarWindow(new Date()).start;
  const ledger=resolve(env.MARKET_DESK_DIR || '.market-desk','execution',accountMode,
    createHash('sha256').update(String(account.id)).digest('hex').slice(0,16),day);
  await mkdir(ledger,{recursive:true,mode:0o700});
  const lock=join(ledger,'.submitting');
  await mkdir(lock,{mode:0o700});
  try{
    if ((await alpaca(host,'/v2/orders?status=open')).length!==0) throw Error('미체결 주문이 있습니다.');
    const existing=await readdir(ledger);
    const output=[];
    for (const row of changes) {
      const id='md-'+createHash('sha256').update([account.id,result.checkedAt,row.symbol].join('|')).digest('hex').slice(0,32);
      if (existing.includes(id+'.json')) continue;
      const position=positions.find(p=>p.symbol===row.symbol);
      const held=positive(position.qty,'보유 수량');
      const {quote}=await alpaca('https://data.alpaca.markets','/v2/stocks/'+encodeURIComponent(row.symbol)+'/quotes/latest?feed=iex');
      const bid=positive(quote?.bp,'매수 호가'),ask=positive(quote?.ap,'매도 호가');
      const quoteAge=Date.now()-Date.parse(quote?.t);
      if (!(quoteAge>=0 && quoteAge<=30000) || ask<bid || ask/bid>1.01) continue;
      const delta=equity*row.targetBps/10000-held*(bid+ask)/2;
      const side=delta>0?'buy':'sell';
      if (side!==(row.targetBps>row.currentBps?'buy':'sell')) continue;
      const limit=side==='buy'?Math.floor(ask*100)/100:Math.ceil(bid*100)/100;
      if (limit<1) continue;
      const max=side==='buy'?Math.max(0,cash-equity*.20):Math.max(0,(held-.000001)*limit);
      const qty=Math.floor(Math.min(Math.abs(delta),max)/limit*1e6)/1e6;
      if (qty<=0) continue;
      const order={symbol:row.symbol,side,qty:String(qty),limit_price:limit.toFixed(2),
        type:'limit',time_in_force:'day',client_order_id:id};
      const amount=qty*limit;
      if (side==='buy') cash-=amount;
      if (!submit) {output.push({symbol:row.symbol,side});continue;}
      await writeFile(join(ledger,id+'.json'),JSON.stringify({amount}),{flag:'wx',mode:0o600});
      // On a timeout the reservation stays in place. Reconcile via client_order_id before any retry.
      const submitted=await alpaca(host,'/v2/orders',order);
      output.push({symbol:row.symbol,side,status:submitted.status});
    }
    return {state:submit?'submitted':'preview',orders:output};
  } finally {
    await rmdir(lock);
  }
}

try {
  console.log(JSON.stringify(await execute()));
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
}
