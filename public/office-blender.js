// The opt-in gallery shares exactly the existing camera and controls. Never reads
// event feeds, broker data, files, local storage, or third-party asset hosts.
import {idleFrame,officeAmbienceLabel} from './office-ambience.js';
import {createOfficeBlenderGPU} from './office-blender-gpu.js';
const LIMIT=512*1024;
export function clipMatrix(rows){
  return new Float32Array([0,1,2,3].flatMap(c=>rows.map(row=>row[c])));
}
export async function boundedModel(response){
  if(!response.ok||response.redirected||Number(response.headers.get('content-length'))>LIMIT)throw Error('asset unavailable');
  const reader=response.body?.getReader();
  if(!reader)throw Error('asset stream unavailable');
  let bytes=0;const chunks=[];
  try{
    while(true){const {done,value}=await reader.read();if(done)break;
      bytes+=value.byteLength;if(bytes>LIMIT){await reader.cancel();throw Error('oversize asset');}chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const joined=new Uint8Array(bytes);let at=0;for(const chunk of chunks){joined.set(chunk,at);at+=chunk.length;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(joined));
}
export async function openBlenderLayer(stage,foreground,signal,onLost){
  const data=await boundedModel(await fetch(new URL('./office-blender-model.json',import.meta.url),{signal,credentials:'omit',redirect:'error'}));
  if(signal.aborted)return null;
  const doc=stage.ownerDocument,holder=doc.createElement('div'),surface=doc.createElement('canvas');
  holder.setAttribute('aria-hidden','true');holder.style.cssText='position:absolute;inset:0;pointer-events:none;display:none';
  surface.style.cssText='width:100%;height:100%;display:block;pointer-events:none';
  holder.attachShadow({mode:'closed'}).append(surface);
  const gl=createOfficeBlenderGPU(surface,data,{onUnavailable:onLost});
  if(!gl||signal.aborted){gl?.dispose();return null;}
  const original=foreground.style.position;foreground.style.position='relative';stage.insertBefore(holder,foreground);
  return {
    idleFrame,officeAmbienceLabel,
    draw(camera,floors,walk,exterior=false){
      // UI and text retain device DPR; the WebGL layer has its own pixel budget.
      const mobile=foreground.clientWidth<600;
      const scale=Math.min(1,Math.sqrt((mobile?390000:890000)/(foreground.width*foreground.height)));
      const ok=gl.render({projection:clipMatrix(camera.rows),floors,interior:walk,exterior,width:Math.max(1,Math.round(foreground.width*scale)),height:Math.max(1,Math.round(foreground.height*scale))});
      if(ok)holder.style.display='block';return ok;
    },
    dispose(){holder.remove();foreground.style.position=original;gl.dispose();}
  };
}
