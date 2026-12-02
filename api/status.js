import {configured,latest,heartbeat} from '../lib/pipeline.js';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method!=='GET') return res.status(405).json({error:'Method not allowed'});
  if (!configured() || !process.env.CRON_SECRET) return res.status(200).json({mode:'setup'});
  try {
    const [{snapshot,reservedUsd},check] = await Promise.all([latest(),heartbeat()]);
    const publicSnapshot = snapshot && {asOf:snapshot.asOf,scans:snapshot.scans,decision:snapshot.decision,
      panel:snapshot.panel,performance:snapshot.performance,publication:snapshot.publication};
    return res.status(200).json({mode:'live',snapshot:publicSnapshot,check,reservedUsd,capUsd:Number(process.env.MONTHLY_MODEL_BUDGET_USD)});
  } catch (error) {
    console.error(error.message);
    return res.status(502).json({mode:'offline'});
  }
}
