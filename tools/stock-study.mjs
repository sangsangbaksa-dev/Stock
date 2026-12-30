// 로컬 다년치 수정 일봉 전용. 계좌와 네트워크를 사용하지 않는다.
import {readFile} from 'node:fs/promises';
import {breadth,simulate} from '../desk-app/lib/strategy-study.js';
const [, ,file,day]=process.argv;
if(!file||!day)throw Error('node tools/stock-study.mjs <일봉.json> <종료일 YYYY-MM-DD, 해당일 제외>');
const rows=JSON.parse(await readFile(file,'utf8'));
const codes=Object.keys(rows);
if(codes.length<10||!codes.every(k=>/^\d{6}$/.test(k)&&Array.isArray(rows[k])))throw Error('국내 주권 10개 이상의 종목별 일봉이 필요합니다.');
const market=breadth(Object.values(rows),day);
const result=codes.map(symbol=>({symbol,...simulate(rows[symbol],day,market)}));
console.log(JSON.stringify({before:day,unit:'bp',strategies:['기본 추세','장세 전환'],result},null,2));
