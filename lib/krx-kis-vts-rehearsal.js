// A deterministic local exchange. Credentials, state and clock are isolated from the CLI user's files.
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syntheticKisTransport} from './krx-kis-demo.js';
import {runVtsTrade} from './krx-kis-vts-execution.js';

const day='2026-12-04',symbol='005930',branch='12345';
const check=ok=>{if(!ok)throw Error('합성 모의 주문 대조에 실패했습니다.');};

async function setup(root,probe){
  const folder=join(root,'kr'),privateRoot=join(root,'private'),dir=join(privateRoot,'kis-vts');
  for(const path of [folder,privateRoot,dir])await mkdir(path,{mode:0o700});
  const put=(path,data)=>writeFile(path,typeof data==='string'?data:JSON.stringify(data),{mode:0o600,flag:'wx'});
  const base={version:1,provider:'kis-openapi',authorizationRef:'SYNTHETIC-OFFLINE-ONLY',
    validFrom:day,validThrough:day,symbols:[symbol]};
  await put(join(dir,'authorization.json'),{...base,scope:'domestic-vts-readonly-preview',orders:false,externalModel:false});
  await put(join(dir,'orders.json'),{...base,scope:'domestic-vts-orders',buy:true,sell:true,cancel:true,
    cycle:true,...(probe?{cancelProbe:true}:{}),maxOrderKrw:100000,maxShares:1,cancelAfterSeconds:5});
  await put(join(dir,'account.env'),['KIS_MODE=paper','KIS_ACCOUNT_PRODUCT=01','KIS_ACCOUNT_NO=00000000',
    'KIS_APP_KEY=demo-key','KIS_APP_SECRET=demo-secret'].join('\n'));
  await put(join(folder,'calendar.json'),{[day]:{open:'09:00',close:'15:30'}});
  const listing=(market,code,group='ST')=>({market,symbol:code,group,name:'합성',basePrice:70000,
    previousVolume:100,entryBlock:null,blocked:null});
  await put(join(folder,'universe.json'),{source:'한국투자증권 종목 마스터',dates:{KOSPI:day,KOSDAQ:day,KONEX:day},
    counts:{KOSPI:1,KOSDAQ:1,KONEX:1},listings:[listing('KOSPI',symbol),listing('KOSDAQ','900001'),listing('KONEX','90000A','KN')]});
  return {folder,privateRoot};
}

async function exercise(root,name,expected){
  const probe=name.startsWith('probe-'),paths=await setup(root,probe),history=new Map();
  let ms=Date.parse(day+'T02:04:00Z'),shares=0,current,requests=0,posts=0,cancels=0;
  const now=()=>new Date(ms),pause=async delay=>{ms+=delay;};
  const hms=()=>new Date(ms+9*3600000).toISOString().slice(11,19).replaceAll(':','');
  async function fetcher(url,options){
    requests++;
    check(url.origin==='https://openapivts.koreainvestment.com:29443');
    const tr=options.headers.tr_id;
    const reply=data=>Response.json({rt_cd:'0',...data},{headers:{tr_id:tr,tr_cont:'D'}});
    if(tr&&options.method==='POST'){
      const body=JSON.parse(options.body);
      if(tr==='VTTC0013U'){
        check(current&&!current.cancel&&body.ORGN_ODNO===current.no&&body.ORD_QTY==='1');
        current.cancel=true;cancels++;
      }else{
        const sell=tr==='VTTC0011U';
        check((sell?shares===1:tr==='VTTC0012U'&&shares===0)&&body.PDNO===symbol&&body.ORD_QTY==='1'&&body.ORD_UNPR===(posts===2?'49000':'70000'));
        current={sell,no:String(++posts).padStart(10,'0'),time:hms(),cancel:false};
        if(name==='lost-ack')throw Error('synthetic disconnect');
      }
      return reply({output:{KRX_FWDG_ORD_ORGNO:branch,ODNO:current.cancel?'0000000004':current.no,ORD_TMD:hms()}});
    }
    if(current&&tr==='VTTC0081R'){
      const {sell,no,time,cancel}=current;
      const limit=posts===3?49000:70000;
      const filled=Number(posts===3?name==='probe-fill':name!==(sell?'cancel-sell':'cancel-buy')),amount=String(filled*limit);
      if(filled)shares=sell?0:1;
      const row={ord_dt:'20261204',ord_gno_brno:branch,odno:no,orgn_odno:'',ord_dvsn_cd:'00',
        sll_buy_dvsn_cd:sell?'01':'02',pdno:symbol,ord_qty:'1',ord_unpr:String(limit),ord_tmd:time,
        tot_ccld_qty:String(filled),tot_ccld_amt:amount,cncl_cfrm_qty:cancel?'1':'0',rmn_qty:String(1-filled-Number(cancel)),
        rjct_qty:'0',cncl_yn:cancel?'Y':'',loan_dt:'',excg_id_dvsn_cd:'KRX'};
      history.set(no,row);
      if(posts===2&&url.searchParams.get('ODNO')===''){
        return reply({output1:[...history.values()].reverse(),output2:{tot_ord_qty:'2',tot_ccld_qty:'2',tot_ccld_amt:'140000'}});
      }
      return reply({output1:[row],output2:{tot_ord_qty:'1',tot_ccld_qty:String(filled),tot_ccld_amt:amount}});
    }
    return syntheticKisTransport('buy',{shares,cash:4000000-shares*70000}).fetcher(url,options);
  }
  const context={...paths,paperOrders:true,now,pause,fetcher};
  const result=await runVtsTrade({...context,mode:'cycle',symbol});
  const [state,orders,cancelCount,retained]=expected;
  check(result.state===state&&result.orderPosts===orders&&result.cancelPosts===cancelCount&&result.networkRequests===requests&&
    result.roundTripComplete===(probe||state==='filled')&&result.retainedShares===retained&&result.legs.every(x=>x.balanceMatched));
  if(probe)check(result.cancellationVerified===(name==='probe-cancel'));
  if(name==='lost-ack'){
    const retry=await runVtsTrade({...context,mode:'resume'});
    check(retry.state==='unresolved'&&retry.reason==='acknowledgement-unknown'&&retry.networkRequests===0);
  }else check(shares===retained);
  check(posts===orders&&cancels===cancelCount);
  return {name,state,simulatedRequests:requests,simulatedOrders:posts,simulatedCancels:cancels,
    legs:result.legs.map(({side,state,filledShares,cancelledShares,balanceMatched})=>
      ({side,state,filledShares,cancelledShares,balanceMatched})),retainedShares:retained??null,
    ...(name==='lost-ack'?{resumeBlocked:true}:{})};
}

export async function rehearseVtsOrders(){
  const cases=[];
  for(const [name,expected] of Object.entries({'round-trip':['filled',2,0,0],'cancel-buy':['cancelled',1,1,0],
    'cancel-sell':['cancelled',2,1,1],'lost-ack':['unresolved',1,0],
    'probe-cancel':['cancelled',3,1,0],'probe-fill':['filled',3,0,1]})){
    const root=await mkdtemp(join(tmpdir(),'stock-vts-demo-'));
    try{cases.push(await exercise(root,name,expected));}
    finally{await rm(root,{recursive:true,force:true});}
  }
  return {version:1,kind:'kis-vts-order-demo',state:'passed',syntheticOnly:true,liveTrading:false,networkRequests:0,
    submission:false,brokerAuthentication:false,cases};
}
