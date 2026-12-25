import {krxPaperTime} from './krx-paper-execution.js';
import {krxBarMs} from './trade-case.js';
import {exchangeBoards} from './market-scope.js';
export const krxMarkets=exchangeBoards;
const types=['listed','requested','fresh','ready','industryKnown'];
const integer=value=>Number.isSafeInteger(value)&&value>=0;

export function freshKrxCoverageQuote(quoteAt,checkedAt) {
  const age=krxPaperTime(checkedAt)-krxPaperTime(quoteAt);
  return age>=0&&age<krxBarMs;
}

export function normaliseKrxCoverage(input,rows,checkedAt) {
  const actual=rows.filter(r=>freshKrxCoverageQuote(r.quoteAt,checkedAt)).length;
  if (!input || !['listed','requested','fresh'].every(key=>integer(input[key])) ||
      input.listed<input.requested || input.requested!==rows.length || input.fresh!==actual) return null;
  const base={listed:input.listed,requested:input.requested,fresh:input.fresh};
  if (input.markets==null) return base;
  if (typeof input.markets!=='object'||Array.isArray(input.markets)||Object.keys(input.markets).length!==krxMarkets.length) return null;
  const markets={};
  for (const market of krxMarkets) {
    const row=input.markets[market];
    const selected=rows.filter(item=>item.listingMarket===market);
    const fresh=selected.filter(item=>freshKrxCoverageQuote(item.quoteAt,checkedAt)).length;
    const known=selected.filter(item=>typeof item.sector==='string'&&item.sector.trim()).length;
    if (!row||!types.every(key=>integer(row[key]))||row.listed<row.requested||row.requested!==selected.length||
        row.fresh!==fresh||row.ready>row.fresh||row.industryKnown!==known) return null;
    markets[market]=Object.fromEntries(types.map(key=>[key,row[key]]));
  }
  if (['listed','requested','fresh'].some(key=>krxMarkets.reduce((s,m)=>s+markets[m][key],0)!==base[key])) return null;
  return {...base,markets};
}

export function matchingKrxCoverage(draft,result) {
  const expected=normaliseKrxCoverage(draft.coverage,draft.rows,draft.checkedAt);
  const actual=normaliseKrxCoverage(result.coverage,result.rows,result.checkedAt);
  return (draft.coverage==null)===(result.coverage==null)
    && (!draft.coverage||expected!==null&&actual!==null&&JSON.stringify(expected)===JSON.stringify(actual));
}
