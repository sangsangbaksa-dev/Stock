// Run via the linked Vercel project. Upload a strict simulation-only projection.
import {readFile} from 'node:fs/promises';
import {privateBlob} from '../lib/private-blob.js';
import {paperProjection} from '../lib/stock-paper-projection.js';
import {publishReview} from '../lib/astra-review-card.js';
try{
  const result=paperProjection(JSON.parse(await readFile('summary.json','utf8')));
  const blob=privateBlob(),name='stock-paper-v1/summary.json',limit=16384;
  const prior=await blob.read(name,{limit});
  if(prior?.value.at&&(!result.at||prior.value.at>result.at))throw Error();
  if(!await blob.write(name,result,prior?.etag??null,{limit}))throw Error();
  if(result.status==='active'){
    let card;
    try{card=JSON.parse(await readFile('astra-view.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
    if(card?.at===result.at)await publishReview(blob,card);
  }
  console.log('paper-only: published');
}catch{console.error('paper-only: upload failed');process.exitCode=2;}
