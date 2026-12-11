// Curated direct company shares accepted for US paper purchases.
export const universe = Object.freeze({
  AAPL:'기술',MSFT:'기술',NVDA:'기술',GOOGL:'커뮤니케이션',META:'커뮤니케이션',
  JPM:'금융',V:'금융',UNH:'헬스케어',JNJ:'헬스케어',XOM:'에너지',CVX:'에너지',
  PG:'필수소비재',WMT:'필수소비재',COST:'필수소비재',CAT:'산업재',UNP:'산업재',
  AMZN:'임의소비재',HD:'임의소비재',NEE:'유틸리티',LIN:'소재'
});

export const isUsEquity = symbol => Object.hasOwn(universe,symbol);
