import {privateBlob} from '../lib/private-blob.js';
import {paperProjection} from '../lib/stock-paper-projection.js';
export default async function handler(req,res){
  if(req.method!=='GET')return res.status(405).end();
  res.setHeader('Cache-Control','no-store');
  try{
    const record=await privateBlob().read('stock-paper-v1/summary.json',{limit:16384});
    if(!record)return res.status(404).end();
    return res.status(200).json(paperProjection(record.value));
  }catch{return res.status(503).end();}
}
