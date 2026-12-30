// Compare measured ratios, never rounded display basis points. Integer KRW
// products use BigInt so exact 30%/20% boundaries remain exact at large values.
export function ratioCompare(value,equity,bps){
  if(Number.isSafeInteger(value)&&Number.isSafeInteger(equity)&&Number.isSafeInteger(bps)){
    const a=BigInt(value)*10000n,b=BigInt(equity)*BigInt(bps);
    return a>b?1:a<b?-1:0;
  }
  return Math.sign(value/equity*10000-bps);
}
export function riskPct(value,equity,limit,status,direction){
  const n=value/equity*100,ordinary=n.toFixed(1);
  if(status==='over'&&(direction==='max'?+ordinary<=limit/100:+ordinary>=limit/100)){
    const precise=n.toFixed(3);
    if(direction==='max'?+precise<=limit/100:+precise>=limit/100)return limit/100+'% '+(direction==='max'?'초과':'미만')+'(반올림 표시)';
    return precise+'%';
  }
  return ordinary+'%';
}
