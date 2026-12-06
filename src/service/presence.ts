import type { Registry } from "../registry/storage.js";
import type { Duty,Visit } from "../registry/types.js";
import { deny,id,interval,label,minute,object,overlaps,reject } from "../registry/rules.js";
import { closeAppointments } from "./appointments.js";
import { closeOpenSuspension } from "./closure.js";
import { credentialProblems,findPosition } from "../roster/placement.js";

export function centered(duty:Duty,site:string) {
  if(duty.center!==site) {
    deny();
  }
  return duty;
}
export function liveDuty(duty:Duty,now:number) {
  return duty.publishedAt!==null && duty.cancelledAt===null && duty.closedAt===null && duty.start<=now && now<duty.end;
}
export function arrived(store:Registry,roster:string) {
  return store.where("visits","roster",roster)[0]??null;
}
export function startVisit(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","roster","reference"]);
  const row=store.get("roster",id(b.roster,"值班安排"));
  const duty=centered(store.get("duties",row.duty),site);
  if(!liveDuty(duty,now) || row.state!=="confirmed" || arrived(store,row.id)) {
    reject("not_on_roster","现有安排未生效、当前不在班次或已有签到");
  }
  const position=findPosition(duty,row.position);
  const issues=credentialProblems(store,row.volunteer,position,now,duty.end);
  if(issues.length) {
    reject("qualification_changed","实际到岗时资质不再满足要求",{issues});
  }
  const reference=id(b.reference,"到岗凭据");
  if(store.all("visits").some(x=>x.arrival===reference)) {
    reject("attendance_reference_used","签到凭据只能使用一次");
  }
  if(store.where("visits","volunteer",row.volunteer).some(x=>x.last===null)) {
    reject("another_visit_open","志愿者还有未签退的值班记录");
  }
  const visit:Visit={id:id(b.id),roster:row.id,duty:duty.id,volunteer:row.volunteer,first:now,last:null,
    arrival:reference,departure:null,recordedBy:site};
  return store.insert("visits",visit);
}

export function activePresence(store:Registry,duty:Duty,now:number) {
  return store.where("visits","duty",duty.id).filter(x=>x.last===null && now>=x.first && now<duty.end)
    .map(visit=>({visit,position:findPosition(duty,store.get("roster",visit.roster).position)}))
    .filter(({visit,position})=>credentialProblems(store,visit.volunteer,position,now,now+1).length===0);
}

export function leaveVisit(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","reference"]);
  const visit=store.get("visits",id(b.id));
  const duty=centered(store.get("duties",visit.duty),site);
  if(visit.last!==null || now<=visit.first || now>duty.end+30*minute) {
    reject("cannot_check_out","签退时间无效或该记录已经结束");
  }
  const working=store.where("requests","duty",duty.id).filter(x=>x.state==="serving" && x.volunteer===visit.volunteer);
  if(working.length) {
    reject("serving_request","请先办结或移交正在协助的事项",{requests:working.map(x=>x.id)});
  }
  const ref=id(b.reference,"签退凭据");
  if(store.all("visits").some(x=>x.departure===ref)) {
    reject("attendance_reference_used","签退凭据只能使用一次");
  }
  visit.last=Math.min(now,duty.end);
  visit.departure=ref;
  return store.update("visits",visit);
}

export function enterBreak(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","visit","start","end","reason"]);
  const visit=store.get("visits",id(b.visit,"签到记录"));
  centered(store.get("duties",visit.duty),site);
  const span=interval(b.start,b.end);
  const last=visit.last??now;
  if(span.start<visit.first || span.end>last || span.end>now) {
    reject("break_outside_visit","停歇区间须在已经发生的服务记录内");
  }
  const existing=store.where("breaks","visit",visit.id);
  if(existing.some(x=>overlaps(x.start,x.end,span.start,span.end))) {
    reject("break_overlaps","一次停歇不能重复核减");
  }
  if(store.where("credits","visit",visit.id).length) {
    reject("hours_already_confirmed","已确认工时需要从更正流程办理");
  }
  return store.insert("breaks",{id:id(b.id),visit:visit.id,...span,reason:label(b.reason,"停歇依据")});
}

export function cancelDuty(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","reason"]);
  const duty=centered(store.get("duties",id(b.id)),site);
  if(duty.cancelledAt!==null || duty.closedAt!==null || now>=duty.start) {
    reject("cannot_cancel","只可取消尚未开班且未关闭的安排");
  }
  const affected=store.where("roster","duty",duty.id).filter(x=>x.state==="confirmed" || x.state==="invited");
  const reason=label(b.reason,"取消原因");
  for(const row of affected) {
    store.update("roster",{...row,state:"withdrawn",endedAt:now,reason});
  }
  closeAppointments(store,duty.id,now,reason);
  duty.cancelledAt=now;
  duty.cancellationReason=reason;
  return {duty:store.update("duties",duty),released:affected.map(x=>x.id)};
}

export function closeDuty(store:Registry,input:unknown,now:number,site:string) {
  const duty=centered(store.get("duties",id(object(input,["id"]).id)),site);
  if(duty.publishedAt===null || duty.cancelledAt!==null || duty.closedAt!==null || now<duty.end) {
    reject("cannot_close","只可关闭已经结束的正式班次");
  }
  const open=store.where("visits","duty",duty.id).filter(x=>x.last===null);
  const unresolved=store.where("requests","duty",duty.id).filter(x=>x.state==="serving" || x.state==="waiting");
  if(open.length || unresolved.length) {
    reject("duty_open_work","班次仍有未签退或未交接的事项",
      {visits:open.map(x=>x.id),requests:unresolved.map(x=>x.id)});
  }
  const visitIds=new Set(store.where("visits","duty",duty.id).map(x=>x.id));
  const tools=store.where("loans","center",site).filter(x=>visitIds.has(x.visit) && x.returnedAt===null);
  if(tools.length) {
    reject("duty_kit_open","仍有本班器材未交回",{loans:tools.map(x=>x.id)});
  }
  const report={absent:[] as string[],worked:[] as string[]};
  for(const row of store.where("roster","duty",duty.id).filter(x=>x.state==="confirmed")) {
    const visit=arrived(store,row.id);
    report[visit ? "worked" : "absent"].push(row.id);
    store.update("roster",{...row,state:"finished",endedAt:now,reason:visit ? null : "没有到岗"});
  }
  closeAppointments(store,duty.id,now);
  closeOpenSuspension(store,duty.id,duty.end);
  duty.closedAt=now;
  return {duty:store.update("duties",duty),...report};
}

export function presenceView(store:Registry,duty:Duty,now:number) {
  const actual=activePresence(store,duty,now);
  const rows=store.where("roster","duty",duty.id);
  return duty.positions.map(position=>{
    const confirmed=rows.filter(x=>x.position===position.id && x.state==="confirmed");
    const present=actual.filter(x=>x.position.id===position.id);
    return {position:position.id,minimum:position.minimum,confirmed:confirmed.length,
      present:present.length,shortage:Math.max(0,position.minimum-present.length),volunteers:present.map(x=>x.visit.volunteer)};
  });
}
