import {timingSafeEqual} from 'node:crypto';
import {configured, scan, redis} from '../lib/pipeline.js';

export default async function handler(req,res) {
  const reply = (status,body)=>res.status(status).json(body);
  if (req.method!=='GET') return reply(405,{error:'Method not allowed'});
  const secret = process.env.CRON_SECRET;
  const actual = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from('Bearer '+secret);
  if (!secret || actual.length!==expected.length || !timingSafeEqual(actual,expected)) return reply(401,{error:'Unauthorized'});
  if (process.env.LEGACY_US_API_ENABLED!=='true') return reply(409,{error:'국내 분석은 로컬 Claude Code에서 실행합니다.'});
  if (!configured()) return reply(503,{error:'Pipeline configuration missing'});
  try { return reply(200,await scan()); }
  catch (error) {
    console.error(error.message);
    try { await redis('SET','market-desk:v1:heartbeat',JSON.stringify({checkedAt:new Date().toISOString(),state:'error'})); }
    catch (storageError) { console.error(storageError.message); }
    return reply(502,{error:'Scan failed'});
  }
}
