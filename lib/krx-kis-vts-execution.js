// Only the dedicated local VTS CLI calls this module. A reservation precedes
// every write. Never replay a POST because its response did not arrive.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {krxSymbol} from '../public/krx-result.js';
import {authorizeKisVts,inquireKisVtsSnapshot} from './krx-kis-vts.js';
import {createVtsOrderClient} from './krx-kis-vts-orders.js';
import {openVtsLedger} from './krx-kis-vts-ledger.js';
import {readKisCalendar} from './krx-kis-input.js';
import {krxSessionBounds} from './krx-feed.js';
import {PaperBlock,blockCode,ensure,orderIntent,prepareVtsTrade,reserveVtsLogin} from './krx-kis-vts-policy.js';

const prefix='/uapi/domestic-stock/v1/';
const reads=new Map([
  ['VTTC8434R','trading/inquire-balance'],['VTTC0081R','trading/inquire-daily-ccld'],
  ['FHKST01010100','quotations/inquire-price'],['FHKST01010200','quotations/inquire-asking-price-exp-ccn'],
  ['FHKST03010200','quotations/inquire-time-itemchartprice'],['VTTC8908R','trading/inquire-psbl-order']
]);

// Independent egress check. Only these VTS routes, a bearer acquired in this
// process and exactly the intent in the pending ledger can reach the transport.
function validateRoute(url,opts,env,session,pending){
  ensure(url instanceof URL&&url.origin==='https://openapivts.koreainvestment.com:29443'&&
    !url.username&&!url.password&&!url.hash&&opts.redirect==='error'&&opts.cache==='no-store'&&
    opts.credentials==='omit'&&opts.signal&&!opts.signal.aborted,'unsafe-request');
  const h=opts.headers,tr=h.tr_id;
  if(!session){
    ensure(opts.method==='POST'&&url.pathname==='/oauth2/tokenP'&&!url.search&&!tr,'unsafe-auth');
    return 'auth';
  }
  ensure(h.appkey===env.KIS_APP_KEY&&h.appsecret===env.KIS_APP_SECRET&&h.authorization==='Bearer '+session.token&&
    h.custtype==='P'&&env.KIS_MODE==='paper','unsafe-auth');
  if(opts.method==='GET'){
    ensure(opts.body===undefined&&reads.has(tr)&&url.pathname===prefix+reads.get(tr),'unsafe-read');
    if(tr.startsWith('V'))ensure(url.searchParams.get('CANO')===env.KIS_ACCOUNT_NO&&
      url.searchParams.get('ACNT_PRDT_CD')==='01','wrong-account');
    return 'read';
  }
  ensure(opts.method==='POST'&&pending&&!url.search,'unsafe-write');
  const b=JSON.parse(opts.body),i=pending.intent;
  ensure(b.CANO===env.KIS_ACCOUNT_NO&&b.ACNT_PRDT_CD==='01'&&b.EXCG_ID_DVSN_CD==='KRX'&&
    b.ORD_DVSN==='00'&&b.ORD_UNPR===String(i.limitKrw),'wrong-order');
  if(tr==='VTTC0013U'){
    ensure(url.pathname===prefix+'trading/order-rvsecncl'&&pending.ref&&!pending.cancelClaimed&&
      pending.counts?.remainingShares>0&&b.ORD_QTY===String(pending.counts.remainingShares)&&
      b.KRX_FWDG_ORD_ORGNO===pending.ref.branchNo&&b.ORGN_ODNO===pending.ref.orderNo&&
      b.RVSE_CNCL_DVSN_CD==='02'&&b.QTY_ALL_ORD_YN==='Y','unsafe-cancel');
    return 'cancel';
  }
  ensure(!pending.ref&&url.pathname===prefix+'trading/order-cash'&&b.PDNO===i.symbol&&b.ORD_QTY===String(i.shares)&&
    (i.side==='buy'?tr==='VTTC0012U'&&!b.SLL_TYPE:tr==='VTTC0011U'&&b.SLL_TYPE==='01'),'unsafe-submit');
  return 'submit';
}

async function canCancelToday(policy,folder,item){
  if(item.day!==policy.today)return false;
  const calendar=await readKisCalendar(folder);
  if(!Object.hasOwn(calendar,item.day)||calendar[item.day]?.open!=='09:00'||calendar[item.day]?.close!=='15:30')return false;
  const session=krxSessionBounds(item.day,calendar),at=+policy.verify();
  return !!session&&at>=session.start&&at<session.end;
}

// A fill and a cancellation are confirmed by cumulative order evidence, then
// reconciled to broker holdings. A successful POST alone never closes a row.
async function reconcile({client,ledger,policy,folder,now,immediateCancel},item){
  const {id,intent,ref}=item;
  ensure(ref,'acknowledgement-unknown');
  let failures=0,afterCancel=0;
  const deadline=Date.parse(ref.orderedAt)+policy.grant.cancelAfterSeconds*1000;
  for(let attempt=0;attempt<policy.grant.cancelAfterSeconds+16;attempt++){
    let counts;
    try{counts=await client.inquire(intent,ref);}
    catch{
      policy.verify();
      if(++failures>=3)throw new PaperBlock('inquiry-unverified');
      continue;
    }
    failures=0;
    item=ledger.observe(id,counts,now());
    if(!counts.remainingShares){
      const target=intent.initialShares+(intent.side==='buy'?1:-1)*counts.filledShares;
      for(let i=0;i<3;i++){
        let balance;
        try{balance=await client.balance(intent.symbol);}
        catch{policy.verify();continue;}
        if(balance.shares!==target)continue;
        ledger.finish(id,balance.shares,now());
        const state=counts.filledShares===intent.shares?'filled':counts.rejectedShares?'rejected':'cancelled';
        return {state,side:intent.side,requestedShares:intent.shares,...counts,balanceMatched:true};
      }
      throw new PaperBlock('balance-unconfirmed');
    }
    if(item.cancelClaimed){
      if(++afterCancel>=8)throw new PaperBlock('cancellation-unconfirmed');
      continue;
    }
    if(!immediateCancel&&!intent.cancelProbe&&+now()<deadline&&!policy.stopped())continue;
    ensure(await canCancelToday(policy,folder,item),'cancellation-window-closed');
    // An acknowledgement can be lost after the exchange received the cancel.
    // Make exactly one durable claim and subsequently perform reads only.
    ensure(!counts.cancelledShares&&!counts.rejectedShares,'mixed-cancellation-unverified');
    try{await client.cancel(intent,ref,counts.remainingShares);}
    catch{
      policy.verify();
      ensure(ledger.inspect(now()).pending?.cancelClaimed,'cancellation-not-sent');
    }
  }
  throw new PaperBlock('reconciliation-timeout');
}

export async function runVtsTrade({folder,privateRoot,mode,decisionName,symbol,paperOrders=false,fetcher,now=()=>new Date(),pause}={}){
  let networkRequests=0,orderPosts=0,cancelPosts=0,ledger,active,session,policy,heldReason;
  let intent,snapshot,stage='local',posting=false;
  const recovering=mode==='resume'||mode==='cancel';
  const legs=[];
  const describe=data=>({version:1,kind:'kis-vts-order',environment:'paper',mode,liveTrading:false,
    submission:orderPosts>0,orderPosts,cancelPosts,networkRequests,...(mode==='cycle'?{legs}:{}),...data});
  try{
    ensure(paperOrders===true&&typeof fetcher==='function','explicit-paper-orders-required');
    ensure(mode==='run'&&typeof decisionName==='string'&&decisionName.length>0&&symbol===undefined||
      mode==='cycle'&&krxSymbol(symbol)&&decisionName===undefined||
      recovering&&decisionName===undefined&&symbol===undefined,'invalid-operation');
    policy=await prepareVtsTrade({folder,privateRoot,mode,decisionName,symbol,now});
    const {env,dir}=policy;
    const binding=createHash('sha256').update(JSON.stringify(['KIS-VTS',env.KIS_ACCOUNT_NO,
      env.KIS_ACCOUNT_PRODUCT,env.KIS_APP_KEY])).digest('hex');
    ledger=openVtsLedger(dir,binding);
    const state=ledger.inspect(now());
    active=state.pending;
    if(recovering){
      ensure(active,'nothing-to-resume');
      ensure(policy.allowed(active.intent.symbol),'order-not-authorized');
      ensure(active.ref,'acknowledgement-unknown');
    }else{
      ensure(!active,'unresolved');
      ensure(!state.dayCount,'already-reserved-today');
    }
    async function transport(url,opts){
      const at=policy.verify();
      if(session)ensure(session.expiresAt>+at+12000,'token-expiring');
      const pending=ledger.inspect(at).pending;
      ensure((pending?.id??null)===(active?.id??null),'ledger-changed');
      const kind=validateRoute(url,opts,env,session,pending);
      if(kind==='submit'){
        ensure(posting&&active&&!policy.stopped()&&isDeepStrictEqual(intent,pending.intent),'submission-blocked');
        posting=false;orderPosts++;
      }
      if(kind==='cancel'){
        // Only the process that claims this validated, still-current remainder
        // may send. No await between the durable claim and the network call.
        ledger.claimCancel(pending.id,at,pending.counts.remainingShares);
        cancelPosts++;
      }
      networkRequests++;
      return fetcher(url,opts);
    }
    const start=await policy.recheck();
    reserveVtsLogin(dir,start);
    stage='auth';
    session=await authorizeKisVts(env,transport,+start);
    ensure(session.expiresAt>+policy.verify()+1000*(policy.grant.cancelAfterSeconds+90),'token-expiring');
    const beforeRequest=async kind=>{
      try{
        policy.verify();
        if(kind==='submit'){
          const time=await policy.recheck();
          ensure(!active&&isDeepStrictEqual(intent,orderIntent(policy,snapshot,intent.side,time,intent.cancelProbe)),'stale-intent');
          active=ledger.reserve(intent,time);
          posting=true;
        }else{
          const current=ledger.inspect(now()).pending;
          ensure(active?.id&&current?.id===active.id&&current.ref,'ledger-changed');
          if(kind==='cancel')ensure(!current.cancelClaimed&&await canCancelToday(policy,folder,current),'cancellation-window-closed');
        }
      }catch(e){heldReason=blockCode(e);throw e;}
    };
    const client=createVtsOrderClient({env,token:session.token,fetcher:transport,now,pause,beforeRequest});
    const context={client,ledger,policy,folder,now,immediateCancel:mode==='cancel'};
    if(recovering){
      stage='reconcile';
      const finished=await reconcile(context,active);
      active=null;
      return describe({...finished,recovered:true});
    }

    async function leg(side,expectedBuy,probe=false){
      stage='snapshot';
      snapshot=await inquireKisVtsSnapshot(env,{symbol:policy.target},{session,now,pause,expectedBuy,
        fetcher:async(url,options)=>{
          try{await policy.recheck();}
          catch(e){heldReason=blockCode(e);throw e;}
          return transport(url,options);
        }});
      intent=orderIntent(policy,snapshot,side,await policy.recheck(),probe);
      stage='submit';
      const ack=await client.submit(intent);
      active=ledger.accept(active.id,ack,now());
      stage='reconcile';
      const result=await reconcile(context,active);
      active=null;
      legs.push(result);
      return {result,ack,limitKrw:intent.limitKrw};
    }
    const first=await leg(mode==='run'?policy.first.decision.side:'buy');
    if(mode==='run')return describe(first.result);
    if(first.result.state!=='filled')return describe({...first.result,roundTripComplete:false,retainedShares:0});
    const proof=x=>({...x.ack,side:x.result.side,limitKrw:x.limitKrw,filledAmountKrw:x.result.filledAmountKrw});
    const last=await leg('sell',[proof(first)]);
    const done=last.result.state==='filled';
    if(done&&policy.grant.cancelProbe){
      const probe=await leg('buy',[proof(first),proof(last)],true);
      const cancellationVerified=probe.result.cancelledShares===1&&cancelPosts===1;
      return describe({...probe.result,roundTripComplete:true,cancellationVerified,retainedShares:probe.result.filledShares});
    }
    return describe({...last.result,roundTripComplete:done,retainedShares:1-last.result.filledShares});
  }catch(error){
    const reason=heldReason??(stage==='auth'?'vts-auth':stage==='submit'&&active?'acknowledgement-unknown':blockCode(error));
    const incomplete=!!active||reason==='unresolved'||reason==='ledger-invalid';
    return describe({state:incomplete?'unresolved':'blocked',reason,requiresReconciliation:incomplete,
      ...(mode==='cycle'?{roundTripComplete:legs[1]?.state==='filled',...(legs[0]?.filledShares?{retainedShares:active?null:1-(legs[1]?.filledShares??0)}:{})}:{})});
  }finally{ledger?.close();}
}
