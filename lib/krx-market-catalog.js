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
  const {dates=null,listings=[]}=exchange??{};
  const counts=dates?Object.fromEntries(exchangeBoards.map(market=>[market,
    dates[market]?listings.filter(row=>row.market===market).length:null])):null;
  const exchangeStatus=!dates?'unavailable':exchangeBoards.every(market=>dates[market])?'complete':'partial';
  const catalog=readKotcCatalog(raw,seoulDay(now),new Set(listings.map(row=>row.symbol)));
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
