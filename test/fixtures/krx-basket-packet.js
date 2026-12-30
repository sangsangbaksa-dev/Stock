import {previousHistorySession,recentHistoryDates} from '../../lib/krx-history-window.js';
import {krxEntryPolicy} from '../../lib/krx-universe.js';

// All fixture rows have fresh direct-equity evidence unless a test overrides it.
export function basketPacket(rows,daily) {
  const checkedAt=rows[0].quoteAt;
  const day=checkedAt.slice(0,10);
  return {draft:{checkedAt,rows:rows.map(row=>({...row,listingMarket:'KOSPI'}))},daily,
    universe:{dates:{KOSPI:day}},entryEligibility:Object.fromEntries(rows.map(({symbol})=>
      [symbol,{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}]))};
}

export const recentBasketBars=(day,make)=>recentHistoryDates(previousHistorySession(day)).map((date,i)=>({date,...make(i)}));
