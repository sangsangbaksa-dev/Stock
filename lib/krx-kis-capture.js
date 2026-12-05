// Offline inspection only. No provider requests, keys, portfolio state or execution dependencies.
const minute=60_000, halfHour=30*minute, offset=9*3_600_000;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const hasShape=(o,keys)=>object(o)&&Object.keys(o).sort().join('|')===[...keys].sort().join('|');
const fail=reason=>{throw Error(reason);};
const digits=(s,pattern)=>typeof s==='string'&&pattern.test(s);
const hhmmss=s=>digits(s,/^(?:[01]\d|2[0-3])[0-5]\d00$/);
const toDay=ms=>new Date(ms+offset).toISOString().slice(0,10);
const at=(ymd,clock)=>Date.parse(ymd+'T'+clock.slice(0,2)+':'+clock.slice(2,4)+':00+09:00');
const amount=(s,positive)=>{
  if(!digits(s,/^\d{1,16}$/))fail('OHLCV는 정수 문자열이어야 합니다.');
  const n=Number(s);
  if(!Number.isSafeInteger(n)||(positive&&n<=0))fail('OHLCV 범위를 확인하세요.');
  return n;
};
function utcInstant(s) {
  if(typeof s!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s))
    fail('응답 수신 시각은 밀리초를 포함한 UTC ISO 시각이어야 합니다.');
  const n=Date.parse(s);
  if(!Number.isFinite(n)||new Date(n).toISOString()!==s)fail('수신 날짜가 유효하지 않습니다.');
  return n;
}
function sample(row) {
  const fields=['stck_oprc','stck_hgpr','stck_lwpr','stck_prpr','cntg_vol'];
  const [o,h,l,c,v]=fields.map((name,i)=>amount(row[name],i!==4));
  if(l>Math.min(o,c)||h<Math.max(o,c)||l>h)fail('저가·고가와 시가·종가가 일치하지 않습니다.');
  return {o,h,l,c,v};
}
const same=(a,b)=>a.o===b.o&&a.h===b.h&&a.l===b.l&&a.c===b.c&&a.v===b.v;
const label=t=>new Date(t+offset).toISOString().slice(11,16);

// Range of *reported labels*, not evidence of an exchange session, fills at the
// open, point-in-time availability to another service, or regulatory entitlement.
export function inspectKisMinuteCapture(input,{now=new Date()}={}) {
  if(!hasShape(input,['version','kind','source','symbol','day','fromLabel','pages'])||
      input.version!==1||input.kind!=='kis-minute-capture'||
      !['synthetic','operator-export'].includes(input.source))fail('KIS 로컬 캡처 v1 형식을 확인하세요.');
  const {symbol,day,fromLabel,pages}=input;
  if(!digits(symbol,/^[0-9A-Z]{6}$/)||!/[0-9]/.test(symbol))fail('종목코드가 잘못됐습니다.');
  if(!digits(day,/^\d{4}-\d{2}-\d{2}$/)||!digits(fromLabel,/^(?:[01]\d|2[0-3]):(?:00|30)$/))
    fail('날짜와 30분 구간 시작표시가 필요합니다.');
  const start=at(day,fromLabel.replace(':','')+'00'),end=start+halfHour;
  if(!Number.isFinite(start)||toDay(start)!==day||toDay(end)!==day)fail('날짜·구간이 잘못됐습니다.');
  if(!(now instanceof Date)||!Number.isFinite(+now))fail('현재 시각이 필요합니다.');
  if(!Array.isArray(pages)||!pages.length||pages.length>8)fail('1~8개 응답 페이지를 넣으세요.');
  const samples=new Map(),compact=day.replaceAll('-','');
  let overlap=0,lastReceipt=-Infinity;
  for (const page of pages) {
    if(!hasShape(page,['trId','request','receivedAt','response'])||page.trId!=='FHKST03010230')
      fail('국내주식 일별 분봉 응답과 요청 항목만 넣으세요.');
    const q=page.request,r=page.response;
    if(!hasShape(q,['FID_COND_MRKT_DIV_CODE','FID_INPUT_ISCD','FID_INPUT_DATE_1','FID_INPUT_HOUR_1','FID_PW_DATA_INCU_YN','FID_FAKE_TICK_INCU_YN'])||
        q.FID_COND_MRKT_DIV_CODE!=='J'||q.FID_INPUT_ISCD!==symbol||q.FID_INPUT_DATE_1!==compact||
        q.FID_PW_DATA_INCU_YN!=='N'||q.FID_FAKE_TICK_INCU_YN!==''||!hhmmss(q.FID_INPUT_HOUR_1))
      fail('요청의 시장·종목·조회 날짜·시간·허봉 설정을 확인하세요.');
    const receipt=utcInstant(page.receivedAt);
    if(receipt<end||receipt>+now)fail('30분 구간이 끝난 뒤 실제로 수신한 응답만 확인합니다.');
    lastReceipt=Math.max(lastReceipt,receipt);
    if(!object(r)||r.rt_cd!=='0'||!Array.isArray(r.output2)||r.output2.length>120)
      fail('성공한 KIS 분봉 응답(페이지당 최대 120행)이 아닙니다.');
    for(const row of r.output2) {
      if(!object(row)||row.stck_bsop_date!==compact||!hhmmss(row.stck_cntg_hour)||
          row.stck_cntg_hour>q.FID_INPUT_HOUR_1)fail('행이 요청 날짜·시간 범위를 벗어났습니다.');
      const t=at(day,row.stck_cntg_hour);
      if(t>receipt)fail('응답을 받은 뒤의 시세가 포함돼 있습니다.');
      if(t<start||t>=end)continue;
      const x=sample(row);
      if(samples.has(t)){
        if(!same(samples.get(t),x))fail('같은 분의 가격 또는 거래량이 서로 다릅니다.');
        overlap++;
      }else samples.set(t,x);
    }
  }
  const missingLabels=[],traded=[];
  for(let t=start;t<end;t+=minute){
    if(!samples.has(t))missingLabels.push(label(t));
    else if(samples.get(t).v>0)traded.push(samples.get(t));
  }
  const status=missingLabels.length?'incomplete':traded.length?'complete-label-range':'no-trades';
  let range=null;
  if(status==='complete-label-range'){
    const volume=traded.reduce((sum,x)=>sum+x.v,0);
    if(!Number.isSafeInteger(volume))fail('합산 거래량이 안전한 계산 범위를 벗어났습니다.');
    range={firstOpen:traded[0].o,high:Math.max(...traded.map(x=>x.h)),low:Math.min(...traded.map(x=>x.l)),
      lastClose:traded.at(-1).c,volume};
  }
  return {kind:'local-kis-minute-inspection',version:1,source:input.source,symbol,day,fromLabel,
    throughLabel:label(end-minute),lastReceivedAt:new Date(lastReceipt).toISOString(),status,
    receivedLabels:samples.size,tradedLabels:traded.length,duplicateRows:overlap,missingLabels,range,
    observationOnly:true,scope:'offline-label-range-only'};
}

// Invented symbol and values; never substitute this for a provider response.
export function syntheticKisCapture(){
  const symbol='999999',day='2024-12-04',date='20241204';
  return {kind:'kis-minute-capture',version:1,source:'synthetic',symbol,day,fromLabel:'09:00',
    pages:[{trId:'FHKST03010230',receivedAt:'2024-12-04T00:30:05.000Z',
      request:{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:symbol,FID_INPUT_DATE_1:date,
        FID_INPUT_HOUR_1:'093000',FID_PW_DATA_INCU_YN:'N',FID_FAKE_TICK_INCU_YN:''},
      response:{rt_cd:'0',output2:Array.from({length:30},(_,i)=>({
        stck_bsop_date:date,stck_cntg_hour:'09'+String(i).padStart(2,'0')+'00',
        stck_oprc:String(1000+i),stck_hgpr:String(1002+i),stck_lwpr:String(999+i),stck_prpr:String(1001+i),cntg_vol:'10',
      })).reverse()}}]};
}
