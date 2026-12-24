import {fetchSearchUniverse} from '../lib/krx-universe.js';
import {buildSearchUniverse,compactUniverse} from '../lib/krx-market-catalog.js';

export function createUniverseHandler({
  load=fetchSearchUniverse,
  readCatalog=()=>process.env.MARKET_DESK_KOTC_CATALOG_JSON,
  clock=()=>new Date(),
}={}){
  return async function handler(req,res) {
    if (req.method!=='GET') return res.status(405).end();
    let exchange;
    try {exchange=await load();} catch {exchange=null;}
    const data=buildSearchUniverse(exchange,readCatalog(),clock());
    // 예전 검색 화면은 기존 모양 그대로 받고, 새 종목 검색 화면만 작은 모양을 요청한다.
    const body=req.query?.format==='compact'?compactUniverse(data,exchange?.listings):data;
    if (data.exchangeStatus!=='complete') {
      res.setHeader('Cache-Control','no-store');
      return res.status(data.listings.length||data.referenceListings.length?200:503).json(body);
    }
    res.setHeader('Cache-Control','public, max-age=300, s-maxage=1800, stale-while-revalidate=3600');
    return res.status(200).json(body);
  };
}

export default createUniverseHandler();
