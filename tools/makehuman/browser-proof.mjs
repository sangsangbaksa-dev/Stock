// Offline browser proof with the actual office WebGL renderer; no external fetch.
// PW_MODULE=/path/playwright-core/index.mjs CHROMIUM=/path/chromium node browser-proof.mjs /path/office-blender-gpu.js output_dir
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PW_MODULE||'playwright-core');
const [gpu,out]=process.argv.slice(2);await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const extra=new URL('../../public/',import.meta.url);
const files={'/office-blender-gpu.js':await readFile(gpu),'/office-makehuman.js':await readFile(new URL('office-makehuman.js',extra)),'/office-makehuman-people.json':await readFile(new URL('office-makehuman-people.json',extra))};
const markup='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#dce1d9}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>';
try{
  for(const [width,height] of [[1040,470],[390,600]]){
    const page=await browser.newPage({viewport:{width,height},hasTouch:width<500,isMobile:width<500});
    let json=0,unexpected=0;
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());if(u.origin!=='https://office.test'){unexpected++;return route.abort();}
      if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:markup});
      if(!files[u.pathname]){unexpected++;return route.abort();}
      if(u.pathname.endsWith('.json'))json++;
      return route.fulfill({contentType:u.pathname.endsWith('.js')?'application/javascript':'application/json',body:files[u.pathname]});
    });
    await page.goto('https://office.test/');
    const res=await page.evaluate(async({width,height})=>{
      const {loadOfficePeople}=await import('./office-makehuman.js'),{createOfficeBlenderGPU}=await import('./office-blender-gpu.js');
      const kit=await loadOfficePeople(),canvas=document.querySelector('canvas');
      const blank={schema:1,kind:'market-desk-blender-mesh',unitsPerMetre:1000,palette:['#ffffff'],floors:[1,2,3].map(level=>({level,positions:[30000,0,0,31000,0,0,32000,0,0],triangles:[0,1,2,0]}))};
      const gpu=createOfficeBlenderGPU(canvas,blank);if(!gpu)throw Error('No real WebGL context');
      const fs=[],xs=width<500?[-.42,.42]:[-1.5,-.50,.50,1.50];
      const states=['talking','working','walking','idle'];
      for(let i=0;i<xs.length;i++){kit.poseActor(fs,{x:xs[i],z:0,index:i,status:states[i],elapsed:921,motion:false});}
      const sx=width<500?.87:.43,sy=sx*width/height;
      const pan=width<500?-.69:-.92;
      const proj=new Float32Array([sx,.03,0,0,0,sy,.01,0,.15*sx,-.14,.2,0,0,pan,0,1]);
      if(!gpu.render({projection:proj,width,height,floors:[{level:1,offset:0,dynamicFaces:fs}]}))throw Error('First paint failed');
      const first=gpu.stats;gpu.render({projection:proj,width,height,floors:[{level:1,offset:0,dynamicFaces:fs}]});
      const gl=canvas.getContext('webgl'),px=new Uint8Array(width*height*4);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,px);
      let covered=0;for(let i=3;i<px.length;i+=4)if(px[i]>32)covered++;
      window.restProof=()=>{
        const render=(cosmetic,status='idle',motion=true)=>{
          const faces=[];const head=kit.poseActor(faces,{x:0,z:0,index:3,status,motion,cosmetic});
          if(!gpu.render({projection:proj,width,height,floors:[{level:1,offset:0,dynamicFaces:faces}]}))throw Error('Rest draw failed');
          const pixels=new Uint8Array(width*height*4);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
          return {pixels,head};
        };
        const sample={cosmetic:true,kind:'look',xOffset:0,zOffset:0,headYaw:.30,headTilt:0,rise:0,stretch:0,liftY:0};
        const diff=(a,b)=>{let n=0;for(let i=0;i<a.pixels.length;i+=4)if([0,1,2,3].some(k=>a.pixels[i+k]!==b.pixels[i+k]))n++;return n;};
        const base=render(null),look=render(sample),stretch=render({...sample,kind:'stretch',headYaw:.06,headTilt:.08,stretch:.13}),
          paused=render(sample,'idle',false),stale=render(sample,'stale');
        const cpu=[];for(let time=0;time<140;time++){const start=performance.now(),faces=[];
          for(let i=0;i<13;i++)kit.poseActor(faces,{index:i,x:(i%4)*2,z:Math.floor(i/4),status:'idle',motion:true,
            cosmetic:i===3?{...sample,headYaw:.3*Math.sin(time*.15)}:null});
          if(time>=20)cpu.push(performance.now()-start);
        }cpu.sort((a,b)=>a-b);
        return {lookChanged:diff(base,look),stretchChanged:diff(base,stretch),pausedChanged:diff(base,paused),staleChanged:diff(base,stale),headStable:JSON.stringify(base.head)===JSON.stringify(look.head),poseOnlyMsP50:cpu[60],poseOnlyMsP95:cpu[114]};
      };
      return{covered,first,next:gpu.stats,glError:gl.getError()};
    },{width,height});
    await page.screenshot({path:join(out,'people-webgl-'+width+'.png')});
    assert(res.covered>4000);assert.equal(res.glError,0);assert.equal(res.first.dynamicUploads,1);assert.equal(res.next.dynamicUploads,1);
    assert.equal(res.first.lastDrawCalls,2);assert.equal(json,1);assert.equal(unexpected,0);
    const rest=await page.evaluate(()=>window.restProof());
    assert(rest.lookChanged>15&&rest.stretchChanged>80);assert.equal(rest.pausedChanged,0);assert.equal(rest.staleChanged,0);assert(rest.headStable);
    console.log(width+'x'+height,JSON.stringify({...res,rest}));await page.close();
  }
}finally{await browser.close();}
