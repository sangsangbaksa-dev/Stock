import {freshKrxCoverageQuote,krxMarkets} from '../public/krx-coverage.js';

export function krxCoverage(listings,rows,series,checkedAt) {
  const freshAt=row=>freshKrxCoverageQuote(row.quoteAt,checkedAt);
  const data=new Map(series.map(item=>[item.symbol,item]));
  const markets=Object.fromEntries(krxMarkets.map(market=>{
    const local=rows.filter(row=>row.listingMarket===market),fresh=local.filter(freshAt);
    return [market,{listed:listings.filter(item=>item.market===market).length,requested:local.length,fresh:fresh.length,
      ready:fresh.filter(row=>{const value=data.get(row.symbol);return value&&!value.issue&&value.daily?.sessions>=20;}).length,
      industryKnown:local.filter(row=>typeof row.sector==='string'&&row.sector.trim()).length}];
  }));
  return {listed:listings.length,requested:rows.length,fresh:rows.filter(freshAt).length,markets};
}
