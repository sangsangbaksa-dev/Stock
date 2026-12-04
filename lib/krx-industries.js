import {seoulDay} from './krx-universe.js';
import {cleanIndustryLabel,canonicalIndustryCode} from '../public/krx-industry.js';

const url='https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13';
const names={'유가':'KOSPI','코스닥':'KOSDAQ','코넥스':'KONEX'};
const maxSize=4*1024*1024;
function plain(html) {
  return html.replace(/<[^>]*>/g,' ').replace(/&(amp|lt|gt|quot|apos|nbsp);/g,(_,s)=>({
    amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '
  })[s]).replace(/\s+/g,' ').normalize('NFKC').trim();
}
export function parseKindIndustries(html) {
  const head=[...html.matchAll(/<th\b[^>]*>([^]*?)<\/th>/gi)].slice(0,4).map(match=>plain(match[1]));
  if (head.join('|')!=='회사명|시장구분|종목코드|업종') throw Error('KRX 업종 목록의 파일 형식이 바뀌었습니다.');
  const counts={KOSPI:0,KOSDAQ:0,KONEX:0};
  const bySymbol={};
  for (const tr of html.matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi)) {
    const cells=Array.from(tr[1].matchAll(/<td\b[^>]*>([^]*?)<\/td>/gi)).slice(0,4);
    if (cells.length<4) continue;
    const [,venue,symbol,industry]=cells.map(match=>plain(match[1]));
    const market=names[venue];
    if(!market||!(/^(?=.*\d)[0-9A-Z]{6}$/.test(symbol))||!industry||industry.includes('�')||industry==='-'||industry.length>100) continue;
    if(Object.hasOwn(bySymbol,symbol)) throw Error('KRX 업종 목록에서 중복 종목을 확인했습니다.');
    bySymbol[symbol]={market,industry};
    counts[market]++;
  }
  return {counts,bySymbol};
}
export async function fetchKindIndustries({signal=AbortSignal.timeout(12000)}={}) {
  const response=await fetch(url,{signal,redirect:'error'});
  if(!response.ok || !response.body) throw Error('KRX 업종 목록 조회 실패');
  const blocks=[];
  let n=0;
  for await (const block of response.body) {
    if((n+=block.length)>maxSize) throw Error('KRX 업종 목록 크기 한도');
    blocks.push(block);
  }
  const html=new TextDecoder('euc-kr').decode(Buffer.concat(blocks,n));
  const {counts,bySymbol}=parseKindIndustries(html);
  if(counts.KOSPI<500 || counts.KOSDAQ<1000 || counts.KONEX<30) throw Error('KRX 업종 목록에 일부 시장이 누락되었습니다.');
  const checked=new Date();
  return {source:url,checkedAt:checked.toISOString(),day:seoulDay(checked),counts,bySymbol};
}
export function listingIndustry(row,overrides,official) {
  const entry=official?.bySymbol?.[row.symbol];
  const officialLabel=entry?.market===row.market?cleanIndustryLabel(entry.industry):null;
  if (officialLabel) {
    const sectorCode=canonicalIndustryCode(entry.industryCode);
    return {sector:officialLabel,sectorSource:'KRX KIND',...(sectorCode?{sectorCode}:{})};
  }
  // Manual names are fallbacks; they cannot split a group already verified by the supplier.
  const override=cleanIndustryLabel(overrides?.[row.symbol]);
  return override?{sector:override,sectorSource:'사용자 지정'}:{sector:null,sectorSource:null};
}
