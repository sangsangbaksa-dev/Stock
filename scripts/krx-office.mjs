import {createServer} from 'node:http';
import {lstat,readFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {officeEventFolder,officeHookEvents,readOfficeState} from '../lib/krx-office-events.js';

const project=fileURLToPath(new URL('../',import.meta.url));
export const officePort=4397;
const css='text/css; charset=utf-8',js='text/javascript; charset=utf-8',html='text/html; charset=utf-8';
const assets=new Map([
  ['/',['office.html',html]],['/office.html',['office.html',html]],
  ['/office-chat.js',['office-chat.js',js]],['/office-chat.css',['office-chat.css',css]],
  ['/office.css',['office.css',css]],['/office.js',['office.js',js]],
  ['/office-state.js',['office-state.js',js]],['/office-scene.js',['office-scene.js',js]],
  ['/office-scene.css',['office-scene.css',css]],['/krx-review-roles.js',['krx-review-roles.js',js]],
]);
const csp="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "+
  "connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const secureHeaders={'Cache-Control':'no-store','Content-Security-Policy':csp,
  'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin','Vary':'Origin, Sec-Fetch-Site'};

export function officeHookSettings(){
  return {hooks:Object.fromEntries(officeHookEvents.map(event=>[
    event,[{hooks:[{type:'command',command:'node',args:['${CLAUDE_PROJECT_DIR}/scripts/krx-office-hook.mjs'],timeout:2}]}],
  ]))};
}

export function createOfficeServer({folder=officeEventFolder(project,process.env.MARKET_DESK_DIR),
  publicDir=join(project,'public'),clock=()=>new Date()}={}) {
  let cacheUntil=0,pending=null,cache=null;
  const server=createServer(async(req,res)=>{
    for(const [key,value] of Object.entries(secureHeaders))res.setHeader(key,value);
    const write=(status,message,contentType='application/json; charset=utf-8')=>{
      res.writeHead(status,{'Content-Type':contentType});
      res.end(req.method==='HEAD'?undefined:message);
    };
    const port=server.address()?.port;
    const local='127.0.0.1:'+port, origin='http://'+local;
    if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==local||
      (req.headers.origin!==undefined&&req.headers.origin!==origin)||
      ['forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto'].some(name=>name in req.headers)||
      ![undefined,'none','same-origin'].includes(req.headers['sec-fetch-site']))
      return write(403,'{"error":"local-origin-only"}');
    if(!['GET','HEAD'].includes(req.method)){
      res.setHeader('Allow','GET, HEAD');return write(405,'{"error":"method"}');
    }
    const path=req.url?.split('?')[0];
    if(!/^\/[A-Za-z0-9_./-]*$/.test(path??'')||path.startsWith('//')||path.includes('..'))
      return write(404,'{"error":"route"}');
    if(path==='/office-state'){
      try{
        const current=clock();
        if(!pending&&(!cache||+current>=cacheUntil||+current<+new Date(cache.serverAt))){
          pending=readOfficeState(folder,current).then(state=>{
            cache=state;cacheUntil=+current+250;return state;
          }).finally(()=>{pending=null;});
        }
        return write(200,JSON.stringify(pending?await pending:cache));
      }catch{return write(503,'{"error":"office-state-unavailable"}');}
    }
    const asset=assets.get(path);
    if(!asset)return write(404,'{"error":"route"}');
    try{
      const file=join(publicDir,asset[0]), info=await lstat(file);
      if(info.isFile()&&info.size<=1048576)return write(200,await readFile(file),asset[1]);
    }catch{}
    return write(404,'{"error":"office-asset-unavailable"}');
  });
  server.requestTimeout=5000;
  server.headersTimeout=5000;
  server.keepAliveTimeout=2500;
  server.maxHeadersCount=32;
  return server;
}

function main(){
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--settings'){
    console.log(JSON.stringify(officeHookSettings(),null,2));return;
  }
  if(args.length===1&&args[0]==='--help'){
    console.log('node scripts/krx-office.mjs [--settings]');return;
  }
  if(args.length){console.error('지원하는 옵션은 --settings 및 --help입니다.');process.exitCode=1;return;}
  const server=createOfficeServer();
  server.on('error',()=>{console.error('3D 사무실: 로컬 포트 4397을 열지 못했습니다. 이미 실행 중인지 확인하세요.');process.exitCode=1;});
  server.listen(officePort,'127.0.0.1',()=>console.log('Claude Code 로컬 사무실: http://127.0.0.1:'+officePort+'/'));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main();
