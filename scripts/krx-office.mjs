import {createServer} from 'node:http';
import {lstat,readFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {inspectOfficeBlenderAsset,officeBlenderAssetName,officeBlenderAssetLimit} from '../lib/office-blender-asset.js';
import {inspectOfficePeopleAsset,officePeopleAsset,officePeopleLimit} from '../lib/office-makehuman-asset.js';
import {createOfficePresence,officePresenceFolder,readOfficePresenceEvent} from '../lib/office-presence.js';
import {officeEventFolder,officeHookEvents,readOfficeState} from '../lib/krx-office-events.js';

const project=fileURLToPath(new URL('../',import.meta.url));
export const officePort=4397;
const css='text/css; charset=utf-8',js='text/javascript; charset=utf-8',html='text/html; charset=utf-8';
const assets=new Map([
  ['/office-blender.js',['office-blender.js',js]],['/office-blender-gpu.js',['office-blender-gpu.js',js]],
  ['/'+officeBlenderAssetName,[officeBlenderAssetName,'application/json; charset=utf-8']],
  ['/',['command-center.html',html]],['/office.html',['command-center.html',html]],
  ['/office-makehuman.js',['office-makehuman.js',js]],
  ['/'+officePeopleAsset,[officePeopleAsset,'application/json; charset=utf-8']],
  ['/office-ambience.js',['office-ambience.js',js]],['/office-arrival.js',['office-arrival.js',js]],
  ['/office-terminal.js',['office-terminal.js',js]],['/office-terminal.css',['office-terminal.css',css]],
  ['/office-chat.js',['office-chat.js',js]],['/office-chat.css',['office-chat.css',css]],
  ['/ds.css',['ds.css',css]],['/mobile.css',['mobile.css',css]],
  ['/office.css',['office.css',css]],['/office.js',['office.js',js]],
  ['/office-state.js',['office-state.js',js]],['/office-plan.js',['office-plan.js',js]],['/office-scene.js',['office-scene.js',js]],
  ['/office-research-stack.js',['office-research-stack.js',js]],['/office-research-stack.css',['office-research-stack.css',css]],
  ['/office-orbit.js',['office-orbit.js',js]],['/office-orbit.css',['office-orbit.css',css]],
  ['/office-scene.css',['office-scene.css',css]],['/krx-review-roles.js',['krx-review-roles.js',js]],
  ['/office-command-wall.css',['office-command-wall.css',css]],['/office-command-wall.js',['office-command-wall.js',js]],
  ['/assets/icons/clawd.webp',['assets/icons/clawd.webp','image/webp']],['/favicon.svg',['favicon.svg','image/svg+xml']],
  ['/mobile.js',['mobile.js',js]],['/agents.html',['agents.html',html]],['/agents.css',['agents.css',css]],['/agents.js',['agents.js',js]],
  ['/agents-state.js',['agents-state.js',js]],['/agents-scene.js',['agents-scene.js',js]],['/agents-map.js',['agents-map.js',js]],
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

// A local setup check, not a Claude invocation or a check of subscription billing.
export async function checkOfficeSetup({projectDir=project,marketDeskDir=process.env.MARKET_DESK_DIR,clock=()=>new Date()}={}){
  const configPath=join(projectDir,'.claude','settings.local.json');
  const expected=officeHookSettings().hooks;
  let setup='missing',matched=[];
  try{
    const folder=await lstat(join(projectDir,'.claude'));
    if(!folder.isDirectory()||folder.isSymbolicLink())throw Error('not a local settings folder');
    const stat=await lstat(configPath);
    if(!stat.isFile()||stat.size>256*1024)throw Error('invalid settings file');
    const contents=await readFile(configPath,'utf8');
    if(Buffer.byteLength(contents)>256*1024)throw Error('settings file grew');
    const cfg=JSON.parse(contents.replace(/^\uFEFF/,''));
    if(!cfg||typeof cfg!=='object'||Array.isArray(cfg))throw Error('invalid object');
    if(cfg.disableAllHooks===true)setup='disabled';
    else{
      matched=Object.keys(expected).filter(event=>{
        const want=expected[event][0].hooks[0],groups=cfg.hooks?.[event];
        return Array.isArray(groups)&&groups.some(group=>!group?.matcher&&Array.isArray(group?.hooks)&&
          group.hooks.some(h=>h?.type===want.type&&h.command===want.command&&
            Array.isArray(h.args)&&h.args.length===1&&h.args[0]===want.args[0]&&!h.if&&h.onFailure!=='block'));
      });
      setup=matched.length===Object.keys(expected).length?'configured':matched.length?'partial':'missing';
    }
  }catch(error){if(error?.code!=='ENOENT')setup='unreadable';}
  let activity='none',lastEventAt=null;
  try{
    const state=await readOfficeState(officeEventFolder(projectDir,marketDeskDir),clock());
    lastEventAt=state.lastEventAt;
    if(lastEventAt)activity=state.stale?'older':'recent';
  }catch{activity='unavailable';}
  return {setup,matched:matched.length,expected:Object.keys(expected).length,activity,lastEventAt,
    note:'로컬 설정과 신호만 확인합니다. Claude 로그인, 구독·과금 또는 모델 실행을 확인하지 않습니다.'};
}

export function createOfficeServer({folder=officeEventFolder(project,process.env.MARKET_DESK_DIR),
  publicDir=join(project,'public'),clock=()=>new Date(),
  presence=createOfficePresence({folder:officePresenceFolder(folder),mode:process.env.MARKET_DESK_OFFICE_PRESENCE,
    apiKey:process.env.MARKET_DESK_OFFICE_HAIKU_API_KEY,clock})}={}) {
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
    const path=req.url?.split('?')[0];
    if(!/^\/[A-Za-z0-9_./-]*$/.test(path??'')||path.startsWith('//')||path.includes('..'))
      return write(404,'{"error":"route"}');
    if(path==='/office-presence'){
      if(['GET','HEAD'].includes(req.method))return write(200,JSON.stringify({enabled:presence.enabled===true}));
      if(req.method==='POST'){
        if(req.headers.origin!==origin)return write(403,'{"error":"local-origin-only"}');
        const checked=await readOfficePresenceEvent(req);
        if(checked.status!==200)return write(checked.status,'{"error":"invalid-presence-event"}');
        return write(200,JSON.stringify(await presence.arrive()));
      }
      res.setHeader('Allow','GET, HEAD, POST');return write(405,'{"error":"method"}');
    }
    if(!['GET','HEAD'].includes(req.method)){
      res.setHeader('Allow','GET, HEAD');return write(405,'{"error":"method"}');
    }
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
      if(asset[0]===officeBlenderAssetName){
        if(!info.isFile()||info.nlink!==1||info.size>officeBlenderAssetLimit)throw Error('Unexpected Blender office asset.');
        const raw=await readFile(file);
        inspectOfficeBlenderAsset(raw);
        return write(200,raw,asset[1]);
      }
      if(asset[0]===officePeopleAsset){
        if(!info.isFile()||info.nlink!==1||info.size>officePeopleLimit)throw Error('Unexpected MakeHuman office asset.');
        const raw=await readFile(file);
        inspectOfficePeopleAsset(raw);
        return write(200,raw,asset[1]);
      }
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

async function main(){
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--settings'){
    console.log(JSON.stringify(officeHookSettings(),null,2));return;
  }
  if(args.length===1&&args[0]==='--check'){
    console.log(JSON.stringify(await checkOfficeSetup(),null,2));return;
  }
  if(args.length===1&&args[0]==='--help'){
    console.log('node scripts/krx-office.mjs [--settings | --check]');return;
  }
  if(args.length){console.error('지원하는 옵션은 --settings, --check 및 --help입니다.');process.exitCode=1;return;}
  const server=createOfficeServer();
  server.on('error',()=>{console.error('3D 사무실: 로컬 포트 4397을 열지 못했습니다. 이미 실행 중인지 확인하세요.');process.exitCode=1;});
  server.listen(officePort,'127.0.0.1',()=>console.log('Claude Code 로컬 사무실: http://127.0.0.1:'+officePort+'/'));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
