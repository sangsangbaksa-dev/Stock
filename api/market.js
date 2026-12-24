import {createKisMarket,maxCodes,quoteCode,reuseSeconds} from '../lib/krx-kis-market.js';
import {privateBlob} from '../lib/private-blob.js';

export function createMarketHandler({market,now=()=>Date.now()}){
  return async function handler(req,res){
    if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).end();}
    const {codes,chart,...other}=req.query??{};
    const list=typeof codes==='string'?codes.split(','):null;
    // 정렬·중복 제거된 요청만 받아 같은 목록이 캐시 하나를 쓰게 한다.
    const clean=!Object.keys(other).length&&!(codes!==undefined&&chart!==undefined)&&
      (codes===undefined||(list&&list.length<=maxCodes&&list.every(quoteCode)&&list.join(',')===[...new Set(list)].sort().join(',')))&&
      (chart===undefined||quoteCode(chart));
    if(!clean){res.setHeader('Cache-Control','no-store');return res.status(400).json({error:'종목코드를 확인해 주세요.'});}
    const data=await market({codes:list,chart:chart??null});
    const seconds=data.state==='ok'?reuseSeconds(now()):Math.min(30,reuseSeconds(now()));
    // 배포 보호 뒤의 개인 화면이라 브라우저에는 남기지 않고 서버 앞 캐시에만 잠깐 둔다.
    res.setHeader('Cache-Control',data.state==='off'?'no-store':'public, max-age=0, s-maxage='+seconds);
    return res.status(200).json(data);
  };
}

export default createMarketHandler({market:createKisMarket({store:process.env.BLOB_READ_WRITE_TOKEN?privateBlob():null,log:message=>console.warn(message)})});
