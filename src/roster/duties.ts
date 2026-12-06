import type { Registry } from "../registry/storage.js";
import type { Duty,Position } from "../registry/types.js";
import { array,choice,hour,id,ids,integer,interval,label,object,overlaps,reject } from "../registry/rules.js";

function position(data:unknown):Position {
  const b=object(data,["id","kind","language","skills","capacity","minimum"]);
  const kind=choice(b.kind,["guide","interpreter","lead"] as const,"岗位");
  const language=b.language==null ? null : id(b.language,"语种");
  const capacity=integer(b.capacity,"名额",1,60);
  if(kind==="interpreter" && language===null) {
    reject("language_required","口译岗位须列明服务语种");
  }
  return {id:id(b.id),kind,language,capacity,minimum:integer(b.minimum,"最低到岗",0,capacity),skills:ids(b.skills,"训练要求")};
}

export function draft(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","center","service","title","positions","start","end"]);
  const center=store.get("centers",id(b.center,"服务站"));
  const service=id(b.service,"服务类型");
  const span=interval(b.start,b.end);
  if(span.start<=now || span.end-span.start>12*hour || !center.services.includes(service)) {
    reject("duty_scope","班次须尚未开班、不超过十二小时且服务在本站范围内");
  }
  const positions=array(b.positions,"岗位",1,24,position);
  if(new Set(positions.map(x=>x.id)).size!==positions.length ||
      positions.some(x=>x.language!==null && !center.languages.includes(x.language))) {
    reject("duty_positions","岗位编号需唯一，且语种在站点服务范围");
  }
  if(!positions.some(x=>x.kind==="lead" && x.minimum>0)) {
    reject("missing_lead","至少需要一名明确的值班负责人");
  }
  const duty:Duty={
    id:id(b.id),center:center.id,service,title:label(b.title,"班次名"),positions,...span,
    publishedAt:null,cancelledAt:null,cancellationReason:null,closedAt:null,
  };
  return store.insert("duties",duty);
}

export function publish(store:Registry,input:unknown,now:number) {
  const duty=store.get("duties",id(object(input,["id"]).id));
  if(duty.publishedAt!==null || duty.cancelledAt!==null || now>=duty.start) {
    reject("cannot_publish","只有未取消、尚未开班的草稿可发布");
  }
  const conflict=store.where("duties","center",duty.center).find(s=>s.service===duty.service
    && s.publishedAt!==null && s.cancelledAt===null && overlaps(s.start,s.end,duty.start,duty.end));
  if(conflict) {
    reject("duplicate_service_window","同站同类服务已有重叠的公开班次",{duty:conflict.id});
  }
  duty.publishedAt=now;
  return store.update("duties",duty);
}

export function canRecruit(duty:Duty,now:number) {
  return duty.publishedAt!==null && duty.cancelledAt===null && duty.closedAt===null && now<duty.start;
}

export function openDuties(store:Registry,from:number,until:number,district?:string) {
  const sites=new Set(store.all("centers").filter(x=>!district || x.district===district).map(x=>x.id));
  return store.all("duties").filter(x=>sites.has(x.center) && x.publishedAt!==null
    && overlaps(x.start,x.end,from,until))
    .sort((a,b)=>a.start-b.start || a.id.localeCompare(b.id))
    .map(({id,center,service,title,positions,start,end,cancelledAt,closedAt})=>({
      id,center,service,title,start,end,cancelled:cancelledAt!==null,closed:closedAt!==null,
      positions:positions.map(({id,kind,language,capacity})=>({id,kind,language,capacity})),
    }));
}
