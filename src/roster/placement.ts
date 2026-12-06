import type { Registry } from "../registry/storage.js";
import type { Duty,Position,Roster } from "../registry/types.js";
import { covers } from "../registry/people.js";
import { partnerCapacity } from "./partners.js";
import { canRecruit } from "./duties.js";
import { absent,deny,hour,id,ids,interval,label,object,overlaps,reject,time } from "../registry/rules.js";

export function offerAvailability(store:Registry,input:unknown,now:number,volunteer:string) {
  const b=object(input,["id","start","end","districts"]);
  const person=store.get("volunteers",volunteer);
  const span=interval(b.start,b.end);
  if(span.start<now || span.end-span.start>7*24*hour || person.status!=="active") {
    reject("bad_availability","只可为在册志愿者提供未来不超过七天的可服务时间");
  }
  return store.insert("availability",{
    id:id(b.id),volunteer,...span,districts:ids(b.districts,"可前往区域"),cancelledAt:null,
  });
}

export function retractAvailability(store:Registry,input:unknown,now:number,volunteer:string) {
  const row=store.get("availability",id(object(input,["id"]).id));
  if(row.volunteer!==volunteer) {
    deny();
  }
  if(row.cancelledAt!==null || now>=row.end) {
    reject("availability_gone","可服务时间已经取消或结束");
  }
  const current=store.where("roster","volunteer",volunteer).filter(x=>x.state==="confirmed");
  const elsewhere=store.where("availability","volunteer",volunteer).filter(x=>x.cancelledAt===null && x.id!==row.id);
  const blocked=current.map(x=>store.get("duties",x.duty)).find(duty=>duty.end>now && duty.cancelledAt===null &&
    !elsewhere.some(x=>supports(store,duty,x)));
  if(blocked) {
    reject("committed_availability","撤回将使正式班次没有可用时间",{duty:blocked.id});
  }
  row.cancelledAt=now;
  return store.update("availability",row);
}

function supports(store:Registry,duty:Duty,value:{start:number;end:number;districts:string[]}) {
  const center=store.get("centers",duty.center);
  return value.start<=duty.start && value.end>=duty.end && (!value.districts.length || value.districts.includes(center.district));
}

export function findPosition(duty:Duty,key:string) {
  return duty.positions.find(x=>x.id===key)??absent("岗位");
}

export function credentialProblems(store:Registry,volunteer:string,position:Position,from:number,until:number) {
  const person=store.get("volunteers",volunteer);
  const active=store.where("credentials","volunteer",person.id).filter(x=>covers(x,from,until));
  const issues=[];
  if(person.status!=="active") {
    issues.push("on_leave");
  }
  if(position.language && !active.some(x=>x.category==="language" && x.subject===position.language)) {
    issues.push("language:"+position.language);
  }
  for(const skill of position.skills) {
    if(!active.some(x=>x.category==="training" && x.subject===skill)) {
      issues.push("training:"+skill);
    }
  }
  return issues;
}

export function validatePlacement(store:Registry,duty:Duty,position:Position,person:string,now:number) {
  const issues=credentialProblems(store,person,position,duty.start,duty.end);
  const free=store.where("availability","volunteer",person).some(x=>x.cancelledAt===null && supports(store,duty,x));
  const conflicts=store.where("roster","volunteer",person).filter(x=>x.state==="confirmed")
    .map(x=>store.get("duties",x.duty)).filter(x=>x.id!==duty.id && x.cancelledAt===null &&
      overlaps(x.start,x.end,duty.start,duty.end));
  const training=store.where("registrations","volunteer",person).filter(x=>x.state==="reserved")
    .map(x=>store.get("workshops",x.workshop)).filter(x=>x.state==="open" && overlaps(x.start,x.end,duty.start,duty.end));
  if(issues.length || !free || conflicts.length || training.length) {
    reject("not_eligible","资质、可服务区间或已有排班无法满足",{issues,available:free,conflicts:conflicts.map(x=>x.id),training:training.map(x=>x.id),checkedAt:now});
  }
}

export function addOffer(store:Registry,input:unknown,now:number,center:string) {
  const b=object(input,["id","duty","position","volunteer","expires"]);
  const duty=store.get("duties",id(b.duty,"班次"));
  if(center!==duty.center) {
    deny();
  }
  const until=time(b.expires,"回复截止");
  if(!canRecruit(duty,now) || until<=now || until>duty.start) {
    reject("offer_closed","班次不能招募或回复期限不在报名前");
  }
  const position=findPosition(duty,id(b.position));
  const volunteer=id(b.volunteer);
  validatePlacement(store,duty,position,volunteer,now);
  const rows=store.where("roster","duty",duty.id);
  const relevant=rows.filter(x=>x.state==="confirmed" || x.state==="invited" && x.expires>now);
  if(relevant.some(x=>x.volunteer===volunteer)) {
    reject("already_invited","同一志愿者本班次已有安排");
  }
  if(partnerCapacity(store,duty,position,store.get("volunteers",volunteer).partner,now).full) {
    reject("position_full","该岗位已没有可发邀约的名额");
  }
  const row:Roster={
    id:id(b.id),duty:duty.id,position:position.id,volunteer,state:"invited",offeredAt:now,
    expires:until,acceptedAt:null,endedAt:null,reason:null,
  };
  return store.insert("roster",row);
}

export function accept(store:Registry,input:unknown,now:number,volunteer:string) {
  const entry=store.get("roster",id(object(input,["id"]).id));
  if(entry.volunteer!==volunteer) {
    deny();
  }
  const duty=store.get("duties",entry.duty);
  if(entry.state!=="invited" || entry.expires<=now || !canRecruit(duty,now)) {
    reject("invitation_expired","邀约已失效或已经处理");
  }
  const position=findPosition(duty,entry.position);
  validatePlacement(store,duty,position,volunteer,now);
  entry.state="confirmed";
  entry.acceptedAt=now;
  return store.update("roster",entry);
}

export function withdraw(store:Registry,input:unknown,now:number,actor:{role:string;id:string}) {
  const b=object(input,["id","reason"]);
  const row=store.get("roster",id(b.id));
  const duty=store.get("duties",row.duty);
  if(actor.role==="volunteer" ? actor.id!==row.volunteer : actor.id!==duty.center) {
    deny();
  }
  if(!canRecruit(duty,now) || !["invited","confirmed"].includes(row.state)) {
    reject("cannot_withdraw","只可在开班前取消仍有效的邀约或安排");
  }
  row.state="withdrawn";
  row.endedAt=now;
  row.reason=label(b.reason,"撤回依据");
  return store.update("roster",row);
}

export function personalRoster(store:Registry,volunteer:string,from:number,until:number,now:number) {
  return store.where("roster","volunteer",volunteer).map(row=>{
    const duty=store.get("duties",row.duty);
    return {row,duty};
  }).filter(x=>overlaps(x.duty.start,x.duty.end,from,until))
    .sort((a,b)=>a.duty.start-b.duty.start || a.row.id.localeCompare(b.row.id))
    .map(({row,duty})=>({assignment:row,duty:duty.id,site:duty.center,title:duty.title,position:row.position,
      status:row.state==="invited" && row.expires<=now ? "expired" : row.state,start:duty.start,end:duty.end}));
}
