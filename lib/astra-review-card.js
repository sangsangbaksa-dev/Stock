import {createHash} from 'node:crypto';

const check=ok=>{if(!ok)throw Error('invalid paper review');};
export const reviewPath='stock-paper-v1/astra-view.json';
export const options={limit:16384};
export function projectReview(source){
  check(source?.kind==='astra-simulation'&&source.model==='gpt-6.3-astra'&&
    typeof source.at==='string'&&new Date(source.at).toISOString()===source.at&&
    Array.isArray(source.rows)&&source.rows.length>0&&source.rows.length<=20);
  const seen=new Set();
  const rows=source.rows.map(({symbol,name,side,shares,price,phase})=>{
    check(typeof symbol==='string'&&/^[0-9A-Z]{6}$/.test(symbol)&&!seen.has(symbol)&&
      typeof name==='string'&&!!name.trim()&&name.length<=80&&['buy','sell','hold'].includes(side)&&
      ['candidate','simulated','hold','blocked'].includes(phase)&&
      Number.isSafeInteger(price)&&price>0&&Number.isSafeInteger(shares)&&shares>=0&&Number.isSafeInteger(price*shares)&&
      (side==='hold')===(phase==='hold')&&((phase==='candidate'||phase==='simulated')===(shares>0)));
    seen.add(symbol);
    const value={symbol,name,side,shares,price,phase};
    const id=createHash('sha256').update(JSON.stringify([source.at,value])).digest('hex');
    return {...value,id};
  });
  return {kind:'astra-simulation',model:source.model,at:source.at,rows};
}
