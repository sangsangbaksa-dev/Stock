// All sessions remain present, but only nine losing next-day outcomes are absent.
export function flowMissingOutcomesFixture(){
 const dates=Array.from({length:54},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10));
 const symbols=Array.from({length:25},(_,i)=>String(900001+i)),eventIndex=i=>i<12?20:30+i-12;
 const sessions=dates.map((date,k)=>({date,marketClose:1000,symbols:Object.fromEntries(symbols.map((symbol,i)=>[symbol,{
 open:100,close:k===eventIndex(i)+1?(i<12?110:i<15?110+i-12:i<24?50:100):100,volume:k===eventIndex(i)?1000:100,marketCapKrw:1e9,
 netBuyKrw:{institution:(i<12?i+1:i<24?20:1)*1e6,foreign:0,retail:0},halted:false,corporateAction:false}]))}));
 const complete={inputKind:'synthetic',sessions,holdoutStart:dates[27],horizons:[1],costBps:20,minEvents:3,variants:[{type:'institution',volumeRatio:5,horizon:1}]};
 const missing=structuredClone(complete);
 for(let i=15;i<24;i++)delete missing.sessions[eventIndex(i)+1].symbols[symbols[i]];
 return {complete,missing,symbols,eventIndex};
}
