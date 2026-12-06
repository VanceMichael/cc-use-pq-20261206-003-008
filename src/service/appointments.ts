import type { Registry } from "../registry/storage.js";
import type { Appointment } from "../registry/types.js";
import { deny,id,interval,label,minute,object,overlaps,reject } from "../registry/rules.js";
import { centered,liveDuty } from "./presence.js";
import { addRequest } from "./requests.js";

export function bookAppointment(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","duty","language","start","end","contactCode"]);
  const duty=centered(store.get("duties",id(b.duty)),site);
  const span=interval(b.start,b.end);
  const language=id(b.language,"服务语种");
  if(duty.publishedAt===null || duty.cancelledAt!==null || duty.closedAt!==null ||
     span.start<Math.max(now,duty.start) || span.end>duty.end ||
     span.end-span.start<10*minute || span.end-span.start>45*minute) {
    reject("slot_not_offered","预约须在公开班次窗口内且持续十到四十五分钟");
  }
  const covers=duty.positions.filter(x=>x.language===language && x.kind!=="lead");
  if(!covers.length) {
    reject("slot_language_missing","本班次没有对应的服务岗位");
  }
  const entries=store.where("appointments","duty",duty.id);
  const contactCode=id(b.contactCode,"联络代号");
  const active=entries.filter(x=>x.status==="scheduled" &&
    overlaps(x.windowStart,x.windowEnd,span.start,span.end));
  if(active.some(x=>x.contactCode===contactCode)) {
    reject("contact_already_booked","该联络代号已有时间相交的预约");
  }
  const concurrent=active.filter(x=>x.language===language);
  const marks=[span.start,...concurrent.map(x=>x.windowStart).filter(x=>x>=span.start && x<span.end)];
  const limit=covers.reduce((sum,row)=>sum+row.capacity,0);
  for(const at of marks) {
    if(concurrent.filter(x=>x.windowStart<=at && at<x.windowEnd).length>=limit) {
      reject("slot_full","相交时段的预约已达到承诺容量",{at,limit});
    }
  }
  const entry:Appointment={id:id(b.id),center:site,duty:duty.id,language,windowStart:span.start,windowEnd:span.end,
    contactCode,createdAt:now,status:"scheduled",request:null,processedAt:null,waiver:null};
  return store.insert("appointments",entry);
}

export function markArrived(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","request","contactCode","summary"]);
  const item=store.get("appointments",id(b.id));
  if(item.center!==site) {
    deny();
  }
  const duty=store.get("duties",item.duty);
  if(item.status!=="scheduled" || !liveDuty(duty,now) ||
      now<Math.max(duty.start,item.windowStart-5*minute) || now>=item.windowEnd) {
    reject("appointment_unavailable","预约未到、已经结束或班次无法接待");
  }
  if(id(b.contactCode)!==item.contactCode) {
    reject("contact_mismatch","联络代号不一致");
  }
  const request=addRequest(store,{id:b.request,duty:duty.id,language:item.language,summary:b.summary},now,site);
  return {appointment:store.update("appointments",{...item,status:"arrived",processedAt:now,request:request.id}),request};
}

export function cancelAppointment(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","reason"]);
  const item=store.get("appointments",id(b.id));
  if(item.center!==site) {
    deny();
  }
  if(item.status!=="scheduled" || now>=item.windowEnd) {
    reject("appointment_locked","只能取消没有到场且未过期的预约");
  }
  return store.update("appointments",{...item,status:"cancelled",processedAt:now,waiver:label(b.reason,"取消依据")});
}
export function closeAppointments(store:Registry,duty:string,now:number,cancelReason?:string) {
  const waiting=store.where("appointments","duty",duty).filter(x=>x.status==="scheduled");
  for(const item of waiting.filter(x=>now>=x.windowEnd || cancelReason!==undefined)) {
    store.update("appointments",{...item,status:cancelReason?"cancelled":"missed",processedAt:now,waiver:cancelReason??null});
  }
}

export function bookings(store:Registry,site:string,from:number,until:number,now:number) {
  const appointments=store.where("appointments","center",site)
    .filter(x=>overlaps(from,until,x.windowStart,x.windowEnd)).sort((a,b)=>a.windowStart-b.windowStart || a.id.localeCompare(b.id))
    .map(({contactCode,...row})=>({...row,elapsed:row.status==="scheduled" && row.windowEnd<=now}));
  const totals={scheduled:0,missed:0,arrived:0,cancelled:0};
  for(const apt of appointments) {
    totals[apt.status]++;
  }
  return {site,from,until,appointments,totals};
}
