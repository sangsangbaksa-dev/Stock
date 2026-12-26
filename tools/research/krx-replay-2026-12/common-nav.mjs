// Offline reproductions require identical dated endpoints, never positional
// pairing of calendars. Missing marks cannot be silently dropped/realigned.
const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
export function alignedReturns(data,keys){
 if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray(keys)||!keys.length)throw new Error('NAV data or selected variants missing');
 let grid=null;const result=new Map();
 for(const key of new Set(keys)){
  const row=Object.hasOwn(data,key)?data[key]:null,dates=row?.dates,nav=row?.nav;
  if(!Array.isArray(dates)||!Array.isArray(nav)||dates.length!==nav.length||dates.length<2
    ||dates.some((d,i)=>!validDate(d)||(i>0&&d<=dates[i-1]))||nav.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<=0))
   throw new Error(`Invalid dated NAV series: ${key}`);
  if(grid&&(grid.length!==dates.length||grid.some((d,i)=>d!==dates[i])))throw new Error(`Incompatible NAV date grid: ${key}`);
  grid??=dates;
  const returns=nav.slice(1).map((v,i)=>v/nav[i]-1);
  if(returns.some(v=>!Number.isFinite(v)||v<=-1))throw new Error(`Invalid NAV return: ${key}`);
  result.set(key,returns);
 }
 return result;
}
