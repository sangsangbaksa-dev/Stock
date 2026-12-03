import {configured,latest,heartbeat} from '../lib/pipeline.js';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method!=='GET') return res.status(405).json({error:'Method not allowed'});
  if (process.env.LEGACY_US_API_ENABLED!=='true') return res.status(200).json({mode:'setup',market:'KRX',runtime:'claude-code'});
  if (!configured() || !process.env.CRON_SECRET) return res.status(200).json({mode:'setup'});
  try {
    const [{snapshot,reservedUsd},check] = await Promise.all([latest(),heartbeat()]);
    const publicSnapshot = snapshot && {asOf:snapshot.asOf,scans:snapshot.scans,decision:snapshot.decision,
      panel:snapshot.panel,performance:snapshot.performance,publication:snapshot.publication,
      lastSuccessAt:snapshot.lastSuccessAt,lastChange:snapshot.lastChange,debateLog:snapshot.debateLog};
    return res.status(200).json({mode:'live',market:'US',snapshot:publicSnapshot,check,nextAt:process.env.SCAN_SCHEDULED==='true'
      ? new Date((Math.floor(Date.now()/1800000)+1)*1800000).toISOString():null,reservedUsd,capUsd:Number(process.env.MONTHLY_MODEL_BUDGET_USD)});
  } catch (error) {
    console.error(error.message);
    return res.status(502).json({mode:'offline'});
  }
}
