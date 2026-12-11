import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,readdir,rmdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isUsEquity} from '../public/us-equities.js';
import {calendarWindow} from '../lib/desktop-check.js';

const env=process.env;
const [resultFile,packetFile]=process.argv.slice(2);
const accountMode=env.EXECUTION_ACCOUNT || 'paper';
const host=accountMode==='live'?'https://api.alpaca.markets':'https://paper-api.alpaca.markets';
const oneTimes=value=>value===1 || typeof value==='string' && /^1(?:\.0+)?$/.test(value);
const nonnegative=value=>{
  if (typeof value!=='string' || !/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) {
    throw Error('계좌 금액 또는 주문 가능 수량을 확인할 수 없습니다.');
  }
  return Number(value);
};
const positive=(value,label)=>{
  const number=typeof value==='number'?value:nonnegative(value);
  if (!Number.isFinite(number) || number<=0) throw Error(label+'에 양수를 설정하세요.');
  return number;
};

async function alpaca(origin,path,body) {
  const response=await fetch(origin+path,{
    redirect:'error',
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
  const result=JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('./desktop-check.mjs',import.meta.url)),
    '--validate-execution',resultFile,packetFile],{encoding:'utf8'}));
  const age=Date.now()-Date.parse(result.checkedAt);
  if (!(age>=0 && age<=20*60000) || result.state!=='complete' || !['full','urgent'].includes(result.packetMode)) {
    throw Error('완료된 20분 이내 분석이 필요합니다.');
  }
  const changes=result.rows.filter(row=>row.targetBps!=null && row.targetBps!==row.currentBps);
  if (!changes.length) return {state:'hold'};
  const account=await alpaca(host,'/v2/account');
  if (typeof account.id!=='string' || !account.id.trim()) throw Error('실행 계좌를 확인할 수 없습니다.');
  const day=calendarWindow(new Date()).start;
  const ledger=resolve(env.MARKET_DESK_DIR || '.market-desk','execution',accountMode,
    createHash('sha256').update(String(account.id)).digest('hex').slice(0,16),day);
  await mkdir(ledger,{recursive:true,mode:0o700});
  const lock=join(ledger,'.submitting');
  await mkdir(lock,{mode:0o700});
  try{
    const open=await alpaca(host,'/v2/orders?status=open');
    if (!Array.isArray(open) || open.length!==0) throw Error('미체결 주문이 있습니다.');
    const existing=await readdir(ledger);
    const output=[];
    // Keep a batch ceiling even if broker balances lag or a sale settles mid-run.
    let remainingBuyBudget=Infinity;
    for (const row of changes) {
      const id='md-'+createHash('sha256').update([account.id,result.checkedAt,row.symbol].join('|')).digest('hex').slice(0,32);
      if (existing.includes(id+'.json')) continue;
      const {quote}=await alpaca('https://data.alpaca.markets','/v2/stocks/'+encodeURIComponent(row.symbol)+'/quotes/latest?feed=iex');
      const bid=positive(quote?.bp,'매수 호가'),ask=positive(quote?.ap,'매도 호가');
      const quoteAge=Date.now()-Date.parse(quote?.t);
      if (!(quoteAge>=0 && quoteAge<=30000) || ask<bid || ask/bid>1.01) continue;
      const [current,configuration,positions,clock]=await Promise.all([
        '/v2/account','/v2/account/configurations','/v2/positions','/v2/clock'
      ].map(path=>alpaca(host,path)));
      if (current.id!==account.id || current.status!=='ACTIVE' || current.currency!=='USD' ||
          current.trading_blocked!==false || current.account_blocked!==false ||
          !oneTimes(current.multiplier) || !oneTimes(configuration.max_margin_multiplier) ||
          configuration.no_shorting!==true) throw Error('1배 한도와 공매도 금지가 확인된 계좌만 주문할 수 있습니다.');
      if (clock.is_open!==true || !(Date.parse(clock.next_close)-Date.now()>=120000) ||
          Date.now()-Date.parse(result.checkedAt)>20*60000) throw Error('분석 시각과 정규장 시간을 확인하세요.');
      if (!Array.isArray(positions) || positions.length!==10 ||
          new Set(positions.map(p=>p.symbol)).size!==10 ||
          positions.some(p=>p.side!=='long' || p.asset_class!=='us_equity' ||
            !result.rows.some(r=>r.symbol===p.symbol))) throw Error('분석과 같은 현물 보유 10종목을 확인하세요.');
      const equity=positive(current.equity,'계좌 평가액');
      const cash=nonnegative(current.cash), cashPower=nonnegative(current.non_marginable_buying_power);
      remainingBuyBudget=Math.min(remainingBuyBudget,Math.max(0,cash-equity*.20),cashPower);
      const position=positions.find(p=>p.symbol===row.symbol);
      const held=positive(position.qty,'보유 수량');
      const delta=equity*row.targetBps/10000-held*(bid+ask)/2;
      const side=delta>0?'buy':'sell';
      if (side!==(row.targetBps>row.currentBps?'buy':'sell')) continue;
      const limit=side==='buy'?Math.floor(ask*100)/100:Math.ceil(bid*100)/100;
      if (limit<1) continue;
      if (side==='buy' && !isUsEquity(row.symbol)) throw Error('등록된 현물 주식만 매수할 수 있습니다.');
      const max=side==='buy'?remainingBuyBudget:Math.min(held,nonnegative(position.qty_available))*limit;
      const qty=Math.floor(Math.min(Math.abs(delta),max)/limit*1e6)/1e6;
      if (qty<=0) continue;
      const order={symbol:row.symbol,side,qty:String(qty),limit_price:limit.toFixed(2),
        type:'limit',time_in_force:'day',client_order_id:id};
      const amount=qty*limit;
      if (side==='buy') remainingBuyBudget-=amount;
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
