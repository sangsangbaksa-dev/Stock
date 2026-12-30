import {options,projectReview,reviewPath} from './astra-review-card.js';

// Acknowledgement records are for simulated reviews only. No execution consumer.
export function reviewHandler({blob,owner,origin,now=Date.now}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    const reply=(code,state,extra={})=>res.status(code).json({state,submission:false,...extra});
    if(!['GET','POST'].includes(req.method))return reply(405,'method');
    const post=req.method==='POST';
    if((post||req.headers.origin)&&req.headers.origin!==origin)return reply(403,'origin');
    if(post&&req.headers['content-type']!=='application/json')return reply(415,'format');
    try{
      if(!await owner(req.headers.cookie))return reply(401,'owner-required');
      const record=await blob.read(reviewPath,options);
      if(!record)return reply(post?409:200,'waiting');
      const data=projectReview(record.value),age=now()-Date.parse(data.at),fresh=age>=0&&age<300000;
      const reviewed=data.rows.filter(r=>record.value.reviewed?.includes(r.id)).map(r=>r.id);
      if(!post)return reply(200,'ready',{data,reviewed,fresh});
      const {id,action}=req.body??{};
      if(action!=='acknowledge-simulation'||Object.keys(req.body).length!==2)return reply(400,'invalid');
      if(!fresh||reviewed.includes(id)||!data.rows.some(r=>r.id===id&&r.phase==='candidate'))return reply(409,'stale');
      const saved=await blob.write(reviewPath,{...data,reviewed:[...reviewed,id]},record.etag,options);
      return saved?reply(200,'reviewed'):reply(409,'conflict');
    }catch{return reply(503,'unavailable');}
  };
}
