import {readFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {seoulDay} from '../lib/krx-universe.js';
import {dailyChart} from '../lib/krx-feed.js';
import {scoreDecision} from '../lib/decision-audit.js';

const folder=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr','decisions');
const today=seoulDay(new Date()).replaceAll('-','');
const files=await readdir(folder).catch(e=>{if(e.code==='ENOENT') return [];throw e;});
const rounds=[],counts={pending:0,missing:0,scored:0,legacyUnscored:0};
for (const file of files.filter(f=>f.endsWith('.json')).sort()) {
  const {recordedAt,result}=JSON.parse(await readFile(join(folder,file),'utf8'));
  const day=seoulDay(new Date(recordedAt)).replaceAll('-','');
  const rows=[];
  counts.legacyUnscored+=result.rows.filter(r=>r.targetBps!=null && r.targetBps!==r.currentBps && !r.tradeCase).length;
  for (const row of result.rows.filter(r=>['debate','urgent'].includes(r.route) && r.tradeCase && r.targetBps!=null && r.targetBps!==r.currentBps)) {
    let outcome={state:'pending'};
    if (today>day) {
      try {
        const packetDay=seoulDay(new Date(result.checkedAt)).replaceAll('-','');
        const calendar=await dailyChart('index/KOSPI',packetDay,today);
        const dates=[...new Set(calendar.map(q=>q.localDate))].sort();
        if (!dates.includes(packetDay)) throw Error('시작일의 지수 일봉 없음');
        const sessions=dates.filter(d=>d>day && d<today);
        const quotes=sessions.length>=row.tradeCase.horizonSessions?await dailyChart('item/'+row.symbol,day,today):[];
        outcome=scoreDecision(row,sessions,quotes);
      } catch { outcome={state:'missing'}; }
    }
    counts[outcome.state]++;
    rows.push({symbol:row.symbol,route:row.route,estimatedNetBps:row.tradeCase.grossEdgeBps-row.tradeCase.roundTripCostBps,...outcome});
  }
  rounds.push({checkedAt:result.checkedAt,recordedAt,rows});
}
console.log(JSON.stringify({counts,rounds},null,2));
