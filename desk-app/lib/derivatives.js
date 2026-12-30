// 한국투자증권 지수 선물·옵션 공개 마스터와 조회 전용 시세. 개별 파생 주문은 지원하지 않는다.
import {crc32, inflateRawSync} from 'node:zlib';
import {paths} from './kis.js';
import {isCalendarDay} from './trading-day.js';

const file='fo_idx_code_mts.mst';
const kst=t=>new Date(t+32400000).toISOString();
function need(ok){if(!ok)throw Error('DERIVATIVE_UNAVAILABLE');}
function numeric(value){
  if(typeof value==='string'&&/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(value))value=value.replaceAll(',','');
  need(typeof value==='string'&&/^-?\d+(\.\d+)?$/.test(value));
  const n=Number(value);
  need(Number.isFinite(n)&&Math.abs(n)<1e8);
  return n;
}
export function parseContracts(text,day){
  const futures=[],options=[];
  for(const line of text.split(/\r?\n/)){
    const [type,code,,name,,raw,month,underlying,label]=line.split('|');
    if(underlying!=='2001'||label!=='KOSPI200'||!['1','5','6'].includes(type))continue;
    const [kind,expiry,strike]=name.trim().split(/\s+/);
    if(!/^\d{4}(0[1-9]|1[012])$/.test(expiry)||expiry<day.slice(0,7).replace('-',''))continue;
    if(type==='1'){
      if(month==='1'&&kind==='F'&&/^A01[A-Z0-9]{3}$/.test(code))futures.push({code,expiry,kind});
    }else if(kind===(type==='5'?'C':'P')&&new RegExp('^'+(kind==='C'?'B':'C')+'01[A-Z0-9]{6}$').test(code)&&
      numeric(raw)>0&&numeric(raw)===numeric(strike))
      options.push({code,expiry,kind,strike:Number(raw)});
  }
  need(futures.length===1&&options.length);
  const expiry=options.map(o=>o.expiry).sort()[0];
  return {future:futures[0],options:options.filter(o=>o.expiry===expiry)};
}
async function master(fetcher,day,signal){
  const response=await fetcher('https://new.real.download.dws.co.kr/common/master/'+file+'.zip',{signal,redirect:'error'});
  need(response.ok);
  const z=Buffer.from(await response.arrayBuffer());
  need(z.length<=2000000&&z.readUInt32LE(0)===0x04034b50&&z.readUInt16LE(8)===8&&
    z.subarray(30,30+z.readUInt16LE(26)).toString()===file);
  const pos=30+z.readUInt16LE(26)+z.readUInt16LE(28);
  const data=inflateRawSync(z.subarray(pos,pos+z.readUInt32LE(18)),{maxOutputLength:4000000});
  need(crc32(data)===z.readUInt32LE(14)&&data.length===z.readUInt32LE(22));
  return parseContracts(new TextDecoder('euc-kr').decode(data),day);
}
function contract(raw,item,day){
  const row=raw?.output1, [kind,expiry,strike]=String(row?.hts_kor_isnm).trim().split(/\s+/);
  const date=String(row?.futs_last_tr_date).replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3');
  need(raw?.output3?.hts_kor_isnm==='KOSPI200'&&kind===item.kind&&expiry===item.expiry&&
    isCalendarDay(date)&&date>=day&&date.slice(0,7).replace('-','')===expiry);
  const price=numeric(row.futs_prpr),change=numeric(row.futs_prdy_ctrt);
  need(price>0&&numeric(row.acml_vol)>0);
  if(kind==='F'){
    const spot=numeric(raw.output3.bstp_nmix_prpr),basis=numeric(row.mrkt_basis);
    need(spot>0&&Math.abs(price-spot-basis)<0.02&&Math.abs(change)<=40);
    return {price,change,spot,basis,date};
  }
  const iv=numeric(row.hts_ints_vltl);
  need(numeric(strike)===item.strike&&numeric(row.acpr)===item.strike&&iv>0&&iv<500);
  return {price,iv,date,strike:item.strike};
}
export async function readBoard(list,request,day,signal){
  const quote=async item=>{
    signal?.throwIfAborted();
    const raw=await request({method:'GET',path:paths.derivativeQuote,tr:'FHMIF10000000',
      params:{FID_COND_MRKT_DIV_CODE:item.kind==='F'?'F':'O',FID_INPUT_ISCD:item.code}});
    signal?.throwIfAborted();
    return contract(raw,item,day);
  };
  const future=await quote(list.future);
  try{
    const distance=o=>Math.abs(o.strike-future.spot);
    const nearest=[...list.options].sort((a,b)=>distance(a)-distance(b)||a.strike-b.strike)[0];
    need(distance(nearest)<=2.5);
    const pair=list.options.filter(o=>o.strike===nearest.strike&&o.expiry===nearest.expiry);
    need(pair.length===2&&pair[0].kind!==pair[1].kind);
    const call=await quote(pair.find(o=>o.kind==='C')),put=await quote(pair.find(o=>o.kind==='P'));
    need(call.date===put.date);
    return {future,call,put};
  }catch{signal?.throwIfAborted();return {future};}
}
export function riskInputs(board,now){
  if(!board?.future||!Number.isFinite(board.at)||now<board.at||now-board.at>=5*60000)return {};
  const time=kst(now),hm=time.slice(11,16);
  if(time.slice(0,10)!==kst(board.at).slice(0,10)||hm<'09:05'||hm>='15:20'||kst(board.at).slice(11,16)<'09:05')return {};
  const {future,call,put}=board;
  if(future.date<=time.slice(0,10))return {};
  const values={futureChangeBps:Math.round(future.change*100),basisBps:Math.round(future.basis/future.spot*10000)};
  if(call&&put&&call.date===put.date&&call.date>time.slice(0,10)&&call.strike===put.strike)
    Object.assign(values,{callIvBps:Math.round(call.iv*100),putIvBps:Math.round(put.iv*100)});
  return values;
}
export function createDerivatives(request,{now=Date.now,fetcher=fetch}={}){
  let saved,list,listDay,pending,attempt=-Infinity;
  async function update(at,signal){
    const day=kst(at).slice(0,10);
    if(listDay!==day){list=await master(fetcher,day,signal);listDay=day;}
    const board=await readBoard(list,request,day,signal);
    if(!signal.aborted&&kst(now()).slice(0,10)===day)saved={...board,at};
  }
  return {
    peek:()=>saved??null,
    async refresh(){
      const at=now();
      if(!pending&&(at<attempt||at-attempt>=60000)){
        attempt=at;saved=null;
        const controller=new AbortController();
        let timer;
        pending=Promise.race([update(at,controller.signal),new Promise(resolve=>{
          timer=setTimeout(()=>{controller.abort();resolve();},4500);
        })]).catch(()=>{}).finally(()=>{clearTimeout(timer);pending=null;});
      }
      await pending;
      return riskInputs(saved,now());
    }
  };
}
