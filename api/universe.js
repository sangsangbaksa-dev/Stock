import {fetchUniverse,markets} from '../lib/krx-universe.js';

export default async function handler(req,res) {
  if (req.method!=='GET') return res.status(405).end();
  try {
    const {listings,dates}=await fetchUniverse();
    const counts=Object.fromEntries(markets.map(market=>[market,listings.filter(row=>row.market===market).length]));
    res.setHeader('Cache-Control','public, max-age=300, s-maxage=1800, stale-while-revalidate=3600');
    return res.status(200).json({dates,counts,listings:listings.map(({market,symbol,name})=>({market,symbol,name}))});
  } catch {
    res.setHeader('Cache-Control','no-store');
    return res.status(503).json({error:'국내 종목 목록을 확인할 수 없습니다.'});
  }
}
