import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

// KRX KIND 2026 late-disclosure notice, reference table, last two rows.
// https://kind.krx.co.kr/external/dst/notice/11637/[한국거래소]%202026년%20올빼미공시%20안내.pdf
// Only confirmed weekday closures. Do not extrapolate a 2027-01-04 open time.
const holidays=Object.freeze({'2026-12-25':null,'2026-12-31':null,'2027-01-01':null});
export async function readKrxOperatingCalendar(root) {
  let local={};
  try { local=JSON.parse(await readFile(join(root,'calendar.json'),'utf8')); }
  catch(error) { if(error.code!=='ENOENT')throw error; }
  if(!local||typeof local!=='object'||Array.isArray(local))throw Error('calendar.json must contain dated entries.');
  return {...local,...holidays};
}
