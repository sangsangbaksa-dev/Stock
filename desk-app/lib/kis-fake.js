// 데모·시험용 가짜 KIS. 네트워크를 쓰지 않는다. 종목명은 실제 대형주, 가격·계좌·체결은 전부 가짜.
// createKisClient와 같은 모양이며 request()로 submitCash/reconcile이 그대로 동작한다.
//
// scenario: 문자열, 문자열 배열, 또는 {이름:true|종목코드|[종목코드]}. 실행 중 fake.scenario를 바꿔도 된다.
//   halted 거래정지 · vi VI발동 · loss 손실 한도 초과 · holiday 휴장 · noCash 주문가능금액 없음
//   rejected 주문 거부 · lostAck 접수 후 응답 유실 · dropped 접수 못 하고 응답 유실
//   noFill 미체결 유지 · partialOnly 부분체결 유지 · stale 실시간 시세 멈춤 · offline 조회 실패
import {kisError,orderRow,paths} from './kis.js';
import {seoulDay} from '../../lib/krx-universe.js';
import {krxOperatingCalendar} from '../../lib/krx-market-calendar.js';

// [코드, 이름, 업종, 기준가(가짜)]
export const fakeStocks=Object.freeze([
  ['005930','삼성전자','전기·전자',71500],
  ['000660','SK하이닉스','전기·전자',182000],
  ['373220','LG에너지솔루션','전기·전자',385000],
  ['207940','삼성바이오로직스','제약',995000],
  ['005380','현대차','운송장비·부품',236000],
  ['000270','기아','운송장비·부품',101500],
  ['068270','셀트리온','제약',178600],
  ['105560','KB금융','금융',81200],
  ['055550','신한지주','금융',52400],
  ['035420','NAVER','IT 서비스',214500],
  ['005490','POSCO홀딩스','금속',312000],
  ['035720','카카오','IT 서비스',43350]
].map(([symbol,name,sector,base])=>Object.freeze({symbol,name,sector,base,market:'KOSPI'})));

const stocks=new Map(fakeStocks.map((s,index)=>[s.symbol,{...s,index}]));
const tick=n=>n<2000?1:n<5000?5:n<20000?10:n<50000?50:n<200000?100:n<500000?500:1000;
const round=n=>Math.round(n/tick(n))*tick(n);
const percent=(part,whole)=>whole?Math.round(part/whole*10000)/100:0;
const compact=d=>d.replaceAll('-','');
const seoulTime=date=>new Date(date.getTime()+9*3600000).toISOString().slice(11,19);
const loss=1100000; // 일·주·누적 한도를 모두 넘는 가짜 손실
const buyFee=amount=>Math.round(amount*0.00015);
const sellFeeTax=amount=>Math.round(amount*0.00195);

function parseScenario(input){
  if(!input)return {};
  if(typeof input==='string')return {[input]:true};
  if(Array.isArray(input))return Object.fromEntries(input.map(name=>[name,true]));
  return {...input};
}

export function createFakeKis({clock=()=>new Date(),scenario,partialMs=2000,fillMs=5000,tickMs=1000}={}){
  const flags=parseScenario(scenario);
  const account=Object.freeze({cano:'00000000',product:'01'});
  const holdings=new Map([
    ['005930',{shares:5,avg:70000}],
    ['105560',{shares:6,avg:82000}],
    ['035720',{shares:10,avg:45000}]
  ]);
  let cash=8708000,posts=0,sequence=100;
  const book=[],fills=[];

  const flag=(name,symbol)=>{
    const value=flags[name];
    return value===true||symbol!==undefined&&(value===symbol||Array.isArray(value)&&value.includes(symbol));
  };
  const today=()=>seoulDay(clock());
  const stock=symbol=>{
    const found=stocks.get(symbol);
    if(!found)throw kisError('KIS_INPUT','가짜 계좌에 없는 종목입니다.');
    return found;
  };
  const online=()=>{if(flag('offline'))throw kisError('KIS_NETWORK','한국투자증권 조회 통신에 실패했습니다.',{sent:true});};
  const priceAt=symbol=>{
    const {base,index}=stock(symbol),t=clock().getTime();
    return round(base*(1+0.006*Math.sin(t/47000+index)+0.003*Math.sin(t/9000+2*index)));
  };
  const openDay=value=>![0,6].includes(new Date(value+'T00:00:00Z').getUTCDay())&&
    krxOperatingCalendar({})[value]!==null;

  // 접수 후 경과 시간에 따라 미체결 → 부분체결 → 체결
  function settle(){
    const now=clock().getTime();
    for(const order of book){
      const elapsed=now-order.acceptedAt;
      const target=flag('noFill',order.symbol)?0:
        elapsed>=fillMs&&!flag('partialOnly',order.symbol)?order.shares:
        elapsed>=partialMs?Math.floor(order.shares/2):0;
      const delta=target-order.filled;
      if(delta<=0||order.day!==today())continue;
      order.filled=target;
      const amount=delta*order.price;
      const held=holdings.get(order.symbol)??{shares:0,avg:0};
      if(order.side==='buy'){
        const feeTax=buyFee(amount);
        held.avg=(held.avg*held.shares+amount)/(held.shares+delta);
        held.shares+=delta;
        cash-=amount+feeTax;
        fills.push({day:order.day,realized:0,feeTax});
      }else{
        const feeTax=sellFeeTax(amount);
        fills.push({day:order.day,realized:Math.round((order.price-held.avg)*delta),feeTax});
        held.shares-=delta;
        cash+=amount-feeTax;
      }
      if(held.shares)holdings.set(order.symbol,held);else holdings.delete(order.symbol);
    }
  }
  const pending=(side,symbol)=>book.filter(o=>o.day===today()&&o.side===side&&(!symbol||o.symbol===symbol));
  const freeCash=()=>flag('noCash')?0:Math.max(0,cash-(flag('loss')?loss:0)-
    pending('buy').reduce((sum,o)=>sum+(o.shares-o.filled)*o.price,0));
  const sellable=symbol=>Math.max(0,(holdings.get(symbol)?.shares??0)-
    pending('sell',symbol).reduce((sum,o)=>sum+o.shares-o.filled,0));

  async function quote(symbol){
    online();
    const {base,sector,index}=stock(symbol),price=priceAt(symbol);
    const open=round(base*(1+0.002*Math.sin(index)));
    return {symbol,price,change:price-base,changeRate:percent(price-base,base),open,
      high:Math.max(open,price,round(base*1.009)),low:Math.min(open,price,round(base*0.991)),
      volume:500000+index*37000+Math.floor(clock().getTime()/1000)%100000,sector,
      halted:flag('halted',symbol),vi:flag('vi',symbol),at:clock().toISOString()};
  }

  async function dailyBars(symbol,n=60){
    online();
    const {base}=stock(symbol);
    let seed=Number(symbol)>>>0;
    const random=()=>{ // mulberry32: 종목마다 항상 같은 모양
      seed=seed+0x6D2B79F5>>>0;
      let t=Math.imul(seed^seed>>>15,seed|1);
      t^=t+Math.imul(t^t>>>7,t|61);
      return ((t^t>>>14)>>>0)/4294967296;
    };
    const bars=[];
    let close=base,time=Date.parse(today()+'T00:00:00Z');
    while(bars.length<n){
      time-=86400000;
      const date=new Date(time).toISOString().slice(0,10);
      if(!openDay(date))continue;
      const open=round(close*(1+(random()-0.5)*0.012));
      bars.push({date,open,high:round(Math.max(open,close)*(1+random()*0.008)),
        low:round(Math.min(open,close)*(1-random()*0.008)),close,volume:Math.round(300000+random()*900000)});
      close=round(close*(1+(random()-0.505)*0.026));
    }
    return bars.reverse();
  }

  function positions(){
    return [...holdings].map(([symbol,{shares,avg}])=>{
      const price=priceAt(symbol),value=price*shares,cost=Math.round(avg*shares);
      return {symbol,name:stock(symbol).name,shares,sellable:sellable(symbol),avgPrice:Math.round(avg*100)/100,
        price,value,pnl:value-cost,pnlRate:percent(value-cost,cost)};
    });
  }

  async function balance(){
    online();
    settle();
    const list=positions();
    const sum=key=>list.reduce((total,row)=>total+row[key],0);
    const depositKrw=cash-(flag('loss')?loss:0),stockValueKrw=sum('value');
    const prevTotalAssetKrw=cash+[...holdings].reduce((total,[symbol,{shares}])=>total+stock(symbol).base*shares,0);
    return {at:clock().toISOString(),depositKrw,d2DepositKrw:depositKrw,totalAssetKrw:depositKrw+stockValueKrw,
      stockValueKrw,purchaseKrw:stockValueKrw-sum('pnl'),evalPnlKrw:sum('pnl'),prevTotalAssetKrw,holdings:list};
  }

  async function buyable(symbol,price){
    online();
    stock(symbol);
    if(!Number.isSafeInteger(price)||price<=0)throw kisError('KIS_INPUT','주문 가격이 잘못되었습니다.');
    settle();
    const amountKrw=freeCash();
    return {amountKrw,shares:Math.floor(amountKrw/price)};
  }

  // KIS inquire-daily-ccld 형식의 행
  const row=o=>{
    const closed=o.day<today();
    return {ord_dt:compact(o.day),odno:o.orderNo,orgn_odno:'',ord_tmd:o.time,pdno:o.symbol,prdt_name:stock(o.symbol).name,
      sll_buy_dvsn_cd:o.side==='buy'?'02':'01',ord_dvsn_cd:'00',ord_qty:String(o.shares),ord_unpr:String(o.price),
      tot_ccld_qty:String(o.filled),tot_ccld_amt:String(o.filled*o.price),
      rmn_qty:String(closed?0:o.shares-o.filled),cnc_cfrm_qty:'0',rjct_qty:'0',cncl_yn:'N',loan_dt:'',excg_id_dvsn_cd:o.route??'KRX'};
  };

  async function orders({from,to}={}){
    online();
    settle();
    const end=to??today(),start=from??end;
    return book.filter(o=>o.day>=start&&o.day<=end).map(o=>orderRow(row(o),today())).reverse();
  }

  async function realizedPnl({from,to}={}){
    online();
    settle();
    const end=to??today(),start=from??end;
    const list=fills.filter(f=>f.day>=start&&f.day<=end);
    const forced=flag('loss')&&today()>=start&&today()<=end?loss:0;
    return {realizedKrw:list.reduce((sum,f)=>sum+f.realized-f.feeTax,0)-forced,
      feeTaxKrw:list.reduce((sum,f)=>sum+f.feeTax,0)};
  }

  async function isTradingDay(value){
    online();
    return !flag('holiday')&&openDay(value);
  }

  const reply=(body)=>({rt_cd:'0',msg_cd:'MCA00000',msg1:'정상처리 되었습니다.',...body,tr_cont:''});

  function accept(tr,params){
    posts++;
    const side=tr==='TTTC0012U'?'buy':'sell';
    const symbol=params.PDNO,shares=Number(params.ORD_QTY),price=Number(params.ORD_UNPR);
    const reject=text=>{throw kisError('KIS_REJECTED','한국투자증권이 요청을 처리하지 않았습니다: '+text,
      {msgCd:'APBK0000',sent:true});};
    const lost=()=>{throw kisError('KIS_NETWORK','주문 응답을 받지 못했습니다. 다시 보내지 말고 주문 내역을 확인하세요.',
      {sent:true});};
    if(flag('dropped',symbol))lost();
    settle();
    if(!stocks.has(symbol)||!(Number.isSafeInteger(shares)&&shares>0)||!(Number.isSafeInteger(price)&&price>0)||
        price%tick(price)||params.ORD_DVSN!=='00'||!['KRX','SOR'].includes(params.EXCG_ID_DVSN_CD))reject('주문 조건 오류');
    if(flag('rejected',symbol))reject('주문 거부');
    if(flag('halted',symbol))reject('거래정지 종목');
    if(flag('holiday'))reject('휴장일');
    if(side==='buy'?freeCash()<shares*price:sellable(symbol)<shares)reject('주문 가능 금액·수량 초과');
    const orderNo=String(++sequence).padStart(10,'0'),time=seoulTime(clock()).replaceAll(':','');
    book.push({day:today(),orderNo,time,symbol,side,shares,price,route:params.EXCG_ID_DVSN_CD,filled:0,acceptedAt:clock().getTime()});
    if(flag('lostAck',symbol))lost();
    return reply({output:{KRX_FWDG_ORD_ORGNO:'00950',ODNO:orderNo,ORD_TMD:time}});
  }

  async function request({method,path,tr,params}={}){
    const post=path===paths.order;
    const trs={[paths.order]:['TTTC0012U','TTTC0011U'],[paths.buyable]:['TTTC8908R'],
      [paths.sellable]:['TTTC8408R'],[paths.ccld]:['TTTC0081R']}[path];
    if(method!==(post?'POST':'GET')||!trs?.includes(tr)||params?.CANO!==account.cano||params.ACNT_PRDT_CD!==account.product)
      throw kisError('KIS_BLOCKED','허용되지 않은 증권사 요청을 차단했습니다.',{sent:false});
    if(post)return accept(tr,{...params});
    online();
    settle();
    if(path===paths.buyable){
      const amount=freeCash();
      return reply({output:{nrcvb_buy_amt:String(amount),
        nrcvb_buy_qty:String(Math.floor(amount/Number(params.ORD_UNPR)))}});
    }
    if(path===paths.sellable){
      return reply({output:{pdno:params.PDNO,cblc_qty:String(holdings.get(params.PDNO)?.shares??0),
        ord_psbl_qty:String(sellable(params.PDNO))}});
    }
    const side=params.SLL_BUY_DVSN_CD;
    const rows=book.filter(o=>o.day>=dash(params.INQR_STRT_DT)&&o.day<=dash(params.INQR_END_DT)&&
      (!params.ODNO||o.orderNo===params.ODNO.padStart(10,'0'))&&(!params.PDNO||o.symbol===params.PDNO)&&
      (!side||side==='00'||(o.side==='buy'?'02':'01')===side)).map(row).reverse();
    const sum=key=>String(rows.reduce((total,r)=>total+Number(r[key]),0));
    return reply({output1:rows,output2:{tot_ord_qty:sum('ord_qty'),tot_ccld_qty:sum('tot_ccld_qty'),
      tot_ccld_amt:sum('tot_ccld_amt')},ctx_area_fk100:'',ctx_area_nk100:''});
  }
  const dash=d=>String(d).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');

  function stream(symbols,{onTick=()=>{},onStatus=()=>{}}={}){
    let wanted=[...new Set(symbols)],closed=false;
    wanted.forEach(stock);
    const emit=(fn,value)=>{try{fn(value);}catch{/* 화면 쪽 오류는 무시 */}};
    const run=()=>{
      if(closed||flag('stale')||flag('holiday')||flag('offline'))return;
      for(const symbol of wanted){
        const {base}=stock(symbol),price=priceAt(symbol);
        emit(onTick,{symbol,price,change:price-base,changeRate:percent(price-base,base),
          volume:500000+Math.floor(clock().getTime()/1000)%100000,tradeDay:today(),tradeTime:seoulTime(clock()),
          at:clock().toISOString(),halted:flag('halted',symbol)});
      }
    };
    const first=setTimeout(()=>{if(closed)return;emit(onStatus,flag('offline')?'error':'open');run();},0);
    const timer=setInterval(run,tickMs);
    return {
      renew(){return !closed && !flag('offline') && wanted.length > 0;},
      update(next){
        const set=[...new Set(next)];
        set.forEach(stock);
        wanted=set;
      },
      close(){
        if(closed)return;
        closed=true;
        clearTimeout(first);
        clearInterval(timer);
        emit(onStatus,'closed');
      }
    };
  }

  // 데모 서버가 종목 목록으로 그대로 쓴다.
  const universe=async()=>fakeStocks.map(({symbol,name,market})=>({symbol,name,market}));

  async function minuteBars(symbol,date,end){
    const {base,index}=stock(symbol);
    const out=[];
    for(let minute=Math.max(480,end-119);minute<=Math.min(1199,end);minute++){
      const sample=t=>round(base*(1+0.006*Math.sin(t/6+index)+0.003*Math.sin(t*1.7+index)));
      const open=sample(minute),close=sample(minute+1),wick=Math.max(1,Math.round(base*.001));
      out.push({date,minute,open,high:Math.max(open,close)+wick,low:Math.min(open,close)-wick,close,
        volume:Math.round(500+200*Math.sin(minute)+150*Math.sin(minute/4))});
    }
    return out;
  }
  const headlines=async()=>[];
  return {account,request,quote,minuteBars,headlines,dailyBars,balance,buyable,orders,realizedPnl,isTradingDay,stream,universe,
    scenario:flags,get posts(){return posts;}};
}
