import {exchangeBoards,marketLinks} from '../public/market-scope.js';
import {seoulDay} from './krx-universe.js';

const maxSize=60*1024;
const maxAgeDays=7;
const atMidnight=s=>Date.parse(s+'T00:00:00Z');
const fieldsOnly=(value,fields)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));

function date(s){
  return typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(atMidnight(s))
    &&new Date(atMidnight(s)).toISOString().slice(0,10)===s;
}

export function readKotcCatalog(raw,today,listedSymbols=new Set()){
  const empty=status=>({status,asOf:null,rows:[]});
  if (raw==null||raw==='') return empty('source-required');
  if (typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>maxSize||!date(today)) return empty('invalid');
  let catalog;
  try {catalog=JSON.parse(raw);} catch {return empty('invalid');}
  if (!fieldsOnly(catalog,['version','source','asOf','items'])||catalog.version!==1||catalog.source!=='KOFIA_KOTC'
      ||!date(catalog.asOf)||catalog.asOf>today||!Array.isArray(catalog.items)||catalog.items.length<1
      ||catalog.items.length>2000) return empty('invalid');
  if ((atMidnight(today)-atMidnight(catalog.asOf))/86400000>maxAgeDays)
    return {status:'stale',asOf:catalog.asOf,rows:[]};

  const rows=[],ids=new Set();
  for (const item of catalog.items) {
    if (!fieldsOnly(item,['symbol','name'])||typeof item.symbol!=='string'||!(/^[0-9A-Z]{6}$/).test(item.symbol)
        ||ids.has(item.symbol)||listedSymbols.has(item.symbol)||typeof item.name!=='string'
        ||!item.name.trim()||item.name.length>100||/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u.test(item.name))
      return empty('invalid');
    ids.add(item.symbol);
    rows.push({market:'K-OTC',symbol:item.symbol,name:item.name.trim(),eligibility:'reference-only'});
  }
  return {status:'available',asOf:catalog.asOf,rows};
}

export function buildSearchUniverse(exchange,raw,now=new Date()){
  const today=seoulDay(now),reported=exchange?.dates;
  const validDates=Object.fromEntries(exchangeBoards.filter(market=>date(reported?.[market])&&reported[market]<=today).map(market=>[market,reported[market]]));
  const dates=Object.keys(validDates).length?validDates:null;
  const listings=(Array.isArray(exchange?.listings)?exchange.listings:[]).filter(row=>dates?.[row.market]);
  const counts=dates?Object.fromEntries(exchangeBoards.map(market=>[market,
    dates[market]?listings.filter(row=>row.market===market).length:null])):null;
  const exchangeStatus=!dates?'unavailable':exchangeBoards.every(market=>dates[market])?'complete':'partial';
  const catalog=readKotcCatalog(raw,today,new Set(listings.map(row=>row.symbol)));
  return {
    dates,counts,exchangeStatus,
    listings:listings.map(({market,symbol,name})=>({market,symbol,name})),
    referenceListings:catalog.rows,
    scope:[
      ...exchangeBoards.map(market=>({
        market,marketType:'exchange-listed',eligibility:'screening-with-verified-data',
        status:dates?.[market]?'available':'unavailable',count:counts?.[market]??null,asOf:dates?.[market]??null,source:marketLinks.exchange,
      })),
      {market:'K-OTC',marketType:'organized-otc',eligibility:'reference-only',status:catalog.status,
        asOf:catalog.asOf,count:catalog.status==='available'?catalog.rows.length:null,source:marketLinks['K-OTC']},
      {market:'K-OTCBB',marketType:'otc-bulletin',eligibility:'reference-only',status:'link-only',
        asOf:null,count:null,source:marketLinks['K-OTCBB']},
      {market:'NXT',marketType:'alternate-venue',eligibility:'venue-only',status:'link-only',
        asOf:null,count:null,source:marketLinks.NXT},
      {market:'PRIVATE',marketType:'private',eligibility:'unsupported',status:'no-verified-catalog',asOf:null,count:null,source:null},
    ],
  };
}

// 종목 검색 화면(/stocks.html)용 작은 응답. 종류·위험 이름은 표로 한 번만 보내고 행에는 번호만 싣는다.
const kinds=['보통주','우선주','스팩','리츠·인프라','외국주식·DR','투자회사'];
const groupKind={RT:3,IF:3,FS:4,DR:4,MF:5};
// 공급 목록이 알려 주는 상태 가운데 앞선 것 하나. stop은 매매가 막혔거나 상장 유지가 걸린 상태.
const riskLabels=new Map([
  ['거래정지',['거래정지','stop']],['정리매매',['정리매매','stop']],['관리종목',['관리종목','stop']],
  ['시장경보 지정',['시장경보','warn']],['시장경보 예고',['시장경보 예고','warn']],
  ['단기과열 또는 지정예고',['단기과열·예고','warn']],['이상급등 지정',['이상급등','warn']],
  ['투자주의 환기',['투자주의 환기','warn']],['불성실공시',['불성실공시','warn']],
  ['저유동성',['저유동성','note']],['기준가 또는 전일 거래량 없음',['기준가·거래 없음','note']],
  ['당일 이상급등 상태 미확인',['상태 미확인','note']],['당일 상품 또는 위험 상태 미확인',['상태 미확인','note']],
]);
const risks=[...new Map([...riskLabels.values()].map(row=>[row[0],row])).values()];
const riskIndex=new Map([...riskLabels].map(([key,[label]])=>[key,risks.findIndex(row=>row[0]===label)]));

function kindOf({symbol,name,group,entryBlock}){
  if(groupKind[group]!=null) return groupKind[group];
  // 거래정지 같은 앞선 상태가 스팩 표시를 가리므로 약식 종목명 규칙(…스팩, …스팩12호)도 함께 본다.
  if(entryBlock==='기업인수목적회사'||/스팩(?:\d+호)?$/.test(name)) return 2;
  // KRX 단축코드 끝자리: 보통주 0, 우선주 5·7·9·K·L·M.
  return /[579KLM]$/.test(symbol)?1:0;
}

export function compactUniverse(data,listings=[]){
  const rows=Object.fromEntries(exchangeBoards.filter(market=>data.dates?.[market]).map(market=>[market,[]]));
  for(const row of listings){
    if(!rows[row.market]) continue;
    const kind=kindOf(row),risk=riskIndex.get(row.blocked??row.entryBlock);
    rows[row.market].push(risk!=null?[row.symbol,row.name,kind,risk]:kind?[row.symbol,row.name,kind]:[row.symbol,row.name]);
  }
  const otc=data.scope.find(row=>row.market==='K-OTC');
  return {version:1,exchangeStatus:data.exchangeStatus,dates:data.dates,kinds,risks,rows,
    reference:{status:otc.status,asOf:otc.asOf,rows:data.referenceListings.map(row=>[row.symbol,row.name])}};
}
