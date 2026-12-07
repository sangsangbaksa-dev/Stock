// Read-only local MCP connector. It never requests sampling, sends a Claude
// prompt, or reads a brokerage/Claude setting. Stdio has no HTTP service.
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {officeEventFolder} from '../lib/krx-office-events.js';
import {officePresenceFolder,readOfficePresenceReceipt} from '../lib/office-presence.js';

const uri='market-desk://office/latest-arrival',versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const tool='office_latest_arrival';
const resource={uri,name:'Market Desk last lobby arrival',mimeType:'application/json',
  description:'Local lobby arrival only. Does not prove any work or trade occurred.'};
const unreadable='The local arrival record could not be verified.';
const safeRead=async readLatest=>{
  try{
    const value=await readLatest();
    return value?{recorded:true,at:value.at}:{recorded:false};
  }catch{return null;} // A failed read is not evidence of an empty office history.
};
const ok=(id,result)=>({jsonrpc:'2.0',id,result});
const error=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
// Validate URI syntax only. Unknown schemes and paths are never resolved or read.
const validResourceUri=value=>typeof value==='string'&&
  /^[A-Za-z][A-Za-z0-9+.-]*:[-A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%]*$/.test(value)&&
  !/%(?![0-9A-Fa-f]{2})/.test(value)&&value.indexOf('#')===value.lastIndexOf('#')&&URL.canParse(value);

export function makeOfficeDesktopConnector({readLatest,notify=()=>{}}){
  let phase=0,watching=false,watched=undefined,generation=0;
  return {
    async message(msg){
      if(!msg||msg.jsonrpc!=='2.0'||typeof msg.method!=='string')return error(null,-32600,'Invalid request');
      if(!Object.hasOwn(msg,'id')){
        if(msg.method==='notifications/initialized'&&phase===1)phase=2;
        return null;
      }
      const {id,method,params}=msg;
      if(!(typeof id==='string'&&id.length<=128||Number.isSafeInteger(id)))return error(null,-32600,'Invalid id');
      if(method==='ping')return ok(id,{});
      if(method==='initialize'&&phase===0){
        if(typeof params?.protocolVersion!=='string')return error(id,-32602,'Protocol version required');
        phase=1;
        return ok(id,{protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],
          capabilities:{tools:{},resources:{subscribe:true}},
          serverInfo:{name:'market-desk-office-arrivals',version:'1.0.0'}});
      }
      if(phase!==2)return error(id,-32000,'Initialize the connector first');
      if(method==='tools/list')return ok(id,{tools:[{name:tool,
        description:'Read the last verified local lobby entry. It never starts a model, asks for a trade or marks work.',
        inputSchema:{type:'object',properties:{},additionalProperties:false},
        annotations:{readOnlyHint:true,openWorldHint:false}}]});
      if(method==='tools/call'){
        if(params?.name!==tool)return error(id,-32602,'Unknown tool');
        const args=params.arguments;
        if(args!==undefined&&(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length))
          return error(id,-32602,'This tool does not accept arguments');
        const state=await safeRead(readLatest);
        if(!state)return ok(id,{isError:true,content:[{type:'text',text:unreadable}]});
        return ok(id,{content:[{type:'text',text:JSON.stringify(state)}]});
      }
      if(method==='resources/list')return ok(id,{resources:[resource]});
      if(method==='resources/templates/list')return ok(id,{resourceTemplates:[]});
      if(['resources/read','resources/subscribe','resources/unsubscribe'].includes(method)){
        if(!params||typeof params!=='object'||Array.isArray(params)||!validResourceUri(params.uri))
          return error(id,-32602,'Invalid resource URI');
        if(params.uri!==uri)return error(id,-32002,'Resource not found');
        if(method==='resources/unsubscribe'){generation++;watching=false;watched=undefined;return ok(id,{});}
        const state=await safeRead(readLatest);
        if(!state)return error(id,-32603,unreadable);
        if(method==='resources/read')return ok(id,{contents:[{uri,mimeType:resource.mimeType,text:JSON.stringify(state)}]});
        generation++;watching=true;watched=state.at;
        return ok(id,{});
      }
      return error(id,-32601,'Method not found');
    },
    async refresh(){
      if(!watching)return;
      // Only a confirmed absent receipt resets the baseline, never a read failure.
      const pollGeneration=generation;
      let receipt;
      try{receipt=await readLatest();}catch{return;}
      if(!watching||generation!==pollGeneration||receipt?.at===watched)return;
      watched=receipt?.at;
      notify({jsonrpc:'2.0',method:'notifications/resources/updated',params:{uri}});
    },
  };
}
const project=fileURLToPath(new URL('../',import.meta.url));
async function main(){
  const args=process.argv.slice(2),node=process.execPath,script=fileURLToPath(import.meta.url);
  if(args.length){
    if(args.length===1&&args[0]==='--config'){
      console.log(JSON.stringify({mcpServers:{'market-desk-office-arrivals':{command:node,args:[script]}}},null,2));
      return;
    }
    process.stderr.write('Usage: node scripts/krx-office-desktop.mjs [--config]\n');process.exitCode=1;return;
  }
  const folder=officePresenceFolder(officeEventFolder(project,process.env.MARKET_DESK_DIR));
  const emit=value=>process.stdout.write(JSON.stringify(value)+'\n');
  const connector=makeOfficeDesktopConnector({readLatest:()=>readOfficePresenceReceipt(folder,{strict:true}),notify:emit});
  let busy=false,buffer='',overflow=false;
  const timer=setInterval(async()=>{
    if(busy)return;busy=true;
    try{await connector.refresh();}finally{busy=false;}
  },2500);
  timer.unref();
  process.stdin.setEncoding('utf8');
  try{
    for await(const chunk of process.stdin){
      for(const [i,line] of chunk.split('\n').entries()){
        if(i>0){
          if(overflow)emit(error(null,-32600,'Message too large'));
          else if(buffer.trim()){
            let request;
            try{request=JSON.parse(buffer);}
            catch{emit(error(null,-32700,'Invalid JSON'));}
            if(request!==undefined){const result=await connector.message(request);if(result)emit(result);}
          }
          buffer='';overflow=false;
        }
        if(!overflow){
          if(buffer.length+line.length>16384){buffer='';overflow=true;}
          else buffer+=line;
        }
      }
    }
  }finally{clearInterval(timer);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
