export function makeKrxResearchDemo() {
  const sessions=[], calendar={};
  for(let day=Date.UTC(2020,0,6);sessions.length<138;day+=86400000){
    const date=new Date(day).toISOString().slice(0,10);
    const weekday=new Date(day).getUTCDay();
    if(!weekday||weekday===6) continue;
    calendar[date]={open:'09:00',close:'15:30'};
    const i=sessions.length, universe={},quotes={};
    for(let k=0;k<15;k++){
      const symbol=String(900001+k);
      const close=Math.round(18000+i*(24+k*6)+Math.sin((i+k)/5)*270-
        Math.max(0,Math.min(22,i-84))*(118-k*4)+Math.max(0,i-110)*(43+k*3));
      const open=close+Math.round(Math.sin((i+k)/2)*105);
      universe[symbol]={state:'eligible',sector:'가상 업종 '+(1+Math.floor(k/3)),sellTaxBps:18};
      quotes[symbol]={open,close,signalClose:close,openVolume:150000,halted:false,corporateAction:false};
    }
    sessions.push({date,universe,quotes});
  }
  return {inputKind:'synthetic',source:'가상 시장 (실존 종목·거래 일정 아님)',initialKrw:50000000,feeBps:7,slippageBps:12,
    participationBps:100,sessions,calendar,holdoutStart:sessions[63].date};
}
