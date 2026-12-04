import {fetchSearchUniverse} from '../lib/krx-universe.js';
import {buildSearchUniverse} from '../lib/krx-market-catalog.js';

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
    if (data.exchangeStatus!=='complete') {
      res.setHeader('Cache-Control','no-store');
      return res.status(data.listings.length||data.referenceListings.length?200:503).json(data);
    }
    res.setHeader('Cache-Control','public, max-age=300, s-maxage=1800, stale-while-revalidate=3600');
    return res.status(200).json(data);
  };
}

export default createUniverseHandler();
