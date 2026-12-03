const newYork = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

const seoul = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

export function compareVolume(bars,korean=false) {
  const zone=korean?seoul:newYork;
  const latest = bars.at(-1);
  if (!latest) return null;
  const local = zone.format(new Date(latest.t));
  const samples = bars.slice(0,-1).filter(bar=>{
    const prior=zone.format(new Date(bar.t));
    return prior.slice(0,10)!==local.slice(0,10) && prior.slice(11)===local.slice(11) && bar.v>0;
  }).slice(-5);
  if (samples.length<3) return null;
  const sorted=samples.map(bar=>bar.v).sort((a,b)=>a-b);
  const midpoint=Math.floor(sorted.length/2);
  const median=sorted.length%2?sorted[midpoint]:(sorted[midpoint-1]+sorted[midpoint])/2;
  return {scope:korean?'네이버증권 국내 30분봉':'Alpaca IEX',slot:local.slice(11),samples:sorted.length,percent:(latest.v/median-1)*100};
}
