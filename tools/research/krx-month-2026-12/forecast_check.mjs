// 앱의 예측 구간(public/site-forecast.js)을 실제 KRX 일봉에 그대로 돌려 적중률을 본다.
// 각 날짜 e에서 e까지의 종가만 넣고(미래 누수 없음) e+1, e+5 종가가 80% 범위 안에 드는지 센다.
// 비교: 중앙선을 '변화 없음' 대신 최근 20일 평균 수익률로 늘린 모멘텀 중앙선의 오차·방향 적중.
import {readFileSync,writeFileSync} from 'node:fs';
import {forecastBand} from '../../../public/site-forecast.js';
const file=process.argv[2]||'/tmp/research/month/closes.json';
const {dates,series,evalFrom}=JSON.parse(readFileSync(file,'utf8'));
const recent=dates.indexOf(evalFrom);
function evaluate(from,to){
  const acc={1:{n:0,hit:0,below:0,above:0},5:{n:0,hit:0,below:0,above:0}};
  let n=0,aeFlat=0,aeMom=0,dirN=0,dirHit=0;
  for(const values of Object.values(series)){
    for(let e=Math.max(from,121);e<=to;e++){
      const pts=[];for(let i=Math.max(0,e-130);i<=e;i++)if(values[i]>0)pts.push({t:dates[i]+'T06:30:00Z',v:values[i]});
      if(pts.length<100||!(values[e]>0))continue;
      const fc=forecastBand(pts,{horizon:5});if(!fc)continue;
      for(const h of [1,5]){
        const y=values[e+h];if(!(y>0))continue;const b=fc.band[h],a=acc[h];a.n++;
        if(y<b.lo)a.below++;else if(y>b.hi)a.above++;else a.hit++;
      }
      const y=values[e+1];
      if(y>0&&values[e-20]>0){
        const mu=Math.log(values[e]/values[e-20])/20,real=Math.log(y/values[e]);
        n++;aeFlat+=Math.abs(real);aeMom+=Math.abs(real-mu);
        if(mu!==0&&real!==0){dirN++;if(Math.sign(mu)===Math.sign(real))dirHit++;}
      }
    }
  }
  const out={};for(const h of [1,5]){const a=acc[h];out['h'+h]={n:a.n,cover:+(a.hit/a.n).toFixed(4),below:+(a.below/a.n).toFixed(4),above:+(a.above/a.n).toFixed(4)};}
  out.pointError={n,maeFlatBps:+(aeFlat/n*1e4).toFixed(1),maeMomentumBps:+(aeMom/n*1e4).toFixed(1),momentumDirectionHit:+(dirHit/dirN).toFixed(4)};
  return out;
}
const res={recent:{from:evalFrom,to:dates.at(-2),...evaluate(recent,dates.length-2)},
  all:{from:dates[121],to:dates.at(-2),...evaluate(121,dates.length-2)}};
console.log(JSON.stringify(res,null,1));
writeFileSync('/tmp/research/month/forecast_check.json',JSON.stringify(res,null,1));
