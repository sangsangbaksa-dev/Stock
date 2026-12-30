const check=ok=>{if(!ok)throw Error('invalid paper snapshot');};
function trade(x){
  check(typeof x.symbol==='string'&&/^[0-9A-Z]{6}$/.test(x.symbol)&&Number.isSafeInteger(x.shares)&&x.shares>0);
  return {symbol:x.symbol,shares:x.shares};
}
function stamp(s){check(typeof s==='string'&&new Date(s).toISOString()===s);return s;}
export function paperProjection(data){
  check(data.kind==='stock-paper'&&data.version===1);
  const base={kind:'stock-paper',version:1};
  if(data.status==='waiting')return {...base,status:'waiting',fills:[],positions:[],returnBps:0};
  check(data.status==='active'&&Number.isSafeInteger(data.returnBps)&&Number.isSafeInteger(data.pending)&&
    data.pending>=0&&data.pending<=20&&Array.isArray(data.fills)&&data.fills.length<=20&&Array.isArray(data.positions)&&data.positions.length<=10);
  return {...base,status:'active',at:stamp(data.at),pending:data.pending,returnBps:data.returnBps,
    positions:data.positions.map(x=>{check(typeof x.name==='string'&&x.name.length<=100);return {...trade(x),name:x.name};}),
    fills:data.fills.map(x=>{check(['buy','sell'].includes(x.side));return {...trade(x),side:x.side,at:stamp(x.at)};})};
}
