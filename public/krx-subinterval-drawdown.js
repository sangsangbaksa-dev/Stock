import {krxPaperObject,krxPaperPrice,krxPaperTime,krxPaperDay,usableKrxOpen} from './krx-paper-execution.js';

const minute=60000;

// Individual intrabar highs/lows are not simultaneous portfolio marks.
// Use only common rows at the declared timestamp and sample cadence.
export function krxSubintervalTracker(evidence,records,names,capital) {
  const maps=new Map(), books=new Map(names.map(name=>[name,{peak:capital,drawdown:0}]));
  const interval=evidence?.intervalMinutes, cadence=interval*minute;
  const declared=krxPaperObject(evidence)&&typeof evidence.source==='string'&&!!evidence.source.trim()&&
    Number.isInteger(interval)&&interval>=1&&interval<=15&&30%interval===0&&Array.isArray(evidence.samples);
  const expectedTimes=new Set();
  if(declared) for(const {open,close} of records) for(let at=open+cadence;at<close;at+=cadence) expectedTimes.add(at);
  let complete=declared&&evidence.samples.length<=expectedTimes.size;
  if(complete) for(const point of evidence.samples){
    const at=krxPaperTime(point?.at);
    if(!expectedTimes.has(at)||maps.has(at)||!krxPaperObject(point?.close)){complete=false;break;}
    maps.set(at,point.close);
  }
  let observed=0,previous=null,openingObserved=0,openingUnverified=0,postFillOpeningObserved=0,postFillOpeningUnverified=0;
  const put=(name,value)=>{
    const b=books.get(name);
    b.peak=Math.max(b.peak,value);
    b.drawdown=Math.max(b.drawdown,1-value/b.peak);
  };

  const captureOpening=(frame,positions)=>{
      if(!complete)return null;
      // Read units and cash before this candle's synthetic orders. A price
      // alone is not an opening print: require the recorded volume and flags.
      return Object.fromEntries(names.map(name=>{
        const {cash,positions:units,fills}=positions[name],count=fills.length;
        if(!units.size)return [name,{holding:false,value:cash,fillCount:count}];
        let value=cash;
        for(const [symbol,count] of units){
          const quote=frame.quotes[symbol];
          if(!usableKrxOpen(quote))return [name,{holding:true,value:null,fillCount:count}];
          value+=count*quote.open;
        }
        return [name,{holding:true,value:Number.isSafeInteger(value)?value:null,fillCount:count}];
      }));
  };
  return {
    skip(){complete=false;},
    opening:captureOpening,
    mark(frame,active,positions,opening) {
      if(!complete) return;
      if(previous!==null&&krxPaperDay(previous)===krxPaperDay(frame.open)&&previous!==frame.open) {
        complete=false;
        return;
      }
      previous=frame.close;
      if(opening&&active.some(name=>opening[name].holding)){
        if(active.every(name=>Number.isSafeInteger(opening[name].value))){
          openingObserved++;
          for(const name of active) put(name,opening[name].value);
        }else openingUnverified++;
      }
      // Orders model fees, taxes and slippage at the same verified opening.
      // Observe the post-fill book at that print before any later rebound.
      // Never invent an opening mark for a surviving, unverified holding.
      if(opening&&active.some(name=>positions[name].fills.length>opening[name].fillCount)){
        const post=captureOpening(frame,positions);
        if(active.every(name=>Number.isSafeInteger(post[name].value))){
          postFillOpeningObserved++;
          for(const name of active)put(name,post[name].value);
        }else postFillOpeningUnverified++;
      }
      for(let at=frame.open+cadence;at<frame.close;at+=cadence){
        const prices=maps.get(at);
        if(!prices){complete=false;return;}
        const marked=[];
        for(const name of active){
          const {cash,positions:units}=positions[name];
          let value=cash;
          for(const [symbol,count] of units) {
            if(!Object.hasOwn(prices,symbol)||!krxPaperPrice(prices[symbol])){complete=false;return;}
            value+=count*prices[symbol];
          }
          if(!Number.isSafeInteger(value)){complete=false;return;}
          marked.push([name,value]);
        }
        for(const [name,val] of marked) put(name,val);
        observed++;
      }
      for(const name of active) put(name,positions[name].history.at(-1).value);
    },
    result(){
      const verified=complete&&observed>0&&observed===expectedTimes.size;
      return {status:verified?'observed':evidence===undefined?'unavailable':'incomplete',
        intervalMinutes:declared?interval:null,observed,expected:expectedTimes.size,openingObserved,openingUnverified,postFillOpeningObserved,postFillOpeningUnverified,
        drawdowns:verified?Object.fromEntries([...books].map(([name,book])=>[name,book.drawdown])):null};
    }
  };
}
