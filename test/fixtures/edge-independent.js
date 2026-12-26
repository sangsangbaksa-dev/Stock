const day=i=>new Date(Date.UTC(2023,0,2+i)).toISOString().slice(0,10);
// Each of 12 discovery and 12 holdout cohorts has a separate 20-session
// outcome window; independent time units rather than a daily chain.
export function separateWindows({gross=450,crash=false}={}){
 const starts=[...Array.from({length:12},(_,i)=>21+21*i),...Array.from({length:12},(_,i)=>280+21*i)];
 const sessions=Array.from({length:540},(_,i)=>({date:day(i),marketClose:crash&&i>=329?900:1000,symbols:{}}));
 for(let n=0;n<16;n++){
  const type=n<8?'institution':'retail',strength=n%8+1,symbol=String(310000+n);
  for(let i=0;i<sessions.length;i++){
   const at=starts.find(t=>t+20===i),period=starts.indexOf(at);
   const market=at===undefined?0:(sessions[i].marketClose/sessions[at].marketClose-1)*10000;
   const edge=type==='institution'&&strength>=7?(crash&&at===322?-500:gross+(period%3-1)*3):0;
   sessions[i].symbols[symbol]={open:10000,close:at===undefined?10000:10000+market+edge,volume:starts.includes(i)?1000:100,marketCapKrw:1e9,
    netBuyKrw:{institution:type==='institution'?strength*1e6:0,foreign:0,retail:type==='retail'?strength*1e6:0}};
  }
 }
 return sessions;
}

