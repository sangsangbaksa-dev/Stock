// 엣지 랩 체험용 가상 자료. 실제 종목·시세가 아니다.
// 기관 강한 순매수 뒤에만 작은 우위를 심고, 평가 구간에 시장 폭락 주간을 하나 넣는다.
function rng(seed) {let s=seed>>>0;return ()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296);}

export function edgeLabDemoInput({names=150,days=520,seed=20261209}={}) {
  const r=rng(seed);
  const gauss=()=>{let u=0,v=0;while(!u)u=r();while(!v)v=r();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
  const dates=[];
  for (let t=Date.UTC(2023,0,2);dates.length<days;t+=86400000) {
    const d=new Date(t).getUTCDay();
    if (d&&d<6) dates.push(new Date(t).toISOString().slice(0,10));
  }
  const crashAt=Math.floor(days*0.78);
  let market=2400;
  const sessions=dates.map((date,i)=>{
    const shock=i>=crashAt&&i<crashAt+5?-0.025:0;
    market*=1+shock+gauss()*0.009+0.0002;
    return {date,marketClose:Math.round(market*100)/100,symbols:{}};
  });
  for (let n=0;n<names;n+=1) {
    const symbol='9'+String(n).padStart(5,'0');
    const beta=0.7+r()*0.6,cap=(2+r()*40)*1e11;
    let price=5000+r()*60000,boost=0,left=0;
    for (let i=0;i<days;i+=1) {
      const m=i?sessions[i].marketClose/sessions[i-1].marketClose-1:0;
      const gap=gauss()*0.004;
      const open=price*(1+gap);
      price=open*(1+beta*m+gauss()*0.018+(left>0?boost:0));
      if (left>0) left-=1;
      const event=i>25&&r()<0.03;
      const base=1e5*(0.7+r()*0.6);
      const netBuyKrw={institution:(r()-0.5)*cap*0.0006,foreign:(r()-0.5)*cap*0.0006,retail:(r()-0.5)*cap*0.0006};
      if (event) {
        const type=['institution','foreign','retail'][Math.floor(r()*3)];
        const strength=r();
        netBuyKrw[type]=cap*(0.0005+strength*0.006);
        // 가상 가정: 기관 상위 강도에만 하루 0.12% 우위
        if (type==='institution'&&strength>0.7) {boost=0.002;left=25;}
        else if (type==='foreign'&&strength>0.7) {boost=0.0004;left=25;}
      }
      sessions[i].symbols[symbol]={open:Math.round(open),close:Math.round(price),
        volume:Math.round(event?base*(5.5+r()*4):base),marketCapKrw:cap,netBuyKrw,halted:false,corporateAction:false};
    }
  }
  return {inputKind:'synthetic',source:'Market Desk 엣지 랩 가상 예시',holdoutStart:dates[Math.floor(days*0.55)],
    costBps:35,sessions};
}
