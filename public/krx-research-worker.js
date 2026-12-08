import {compareKrxResearch} from './krx-research.js';
import {makeKrxResearchDemo} from './krx-research-demo.js';

self.onmessage=async({data})=>{
  try {
    const input=data.demo?makeKrxResearchDemo():JSON.parse(await data.file.text());
    self.postMessage({result:compareKrxResearch(input,{targetBps:data.targetBps})});
  } catch(error){
    self.postMessage({error:error instanceof SyntaxError?'JSON 형식을 확인하세요.':error.message});
  }
};
