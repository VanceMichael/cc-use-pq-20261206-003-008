import type { Registry } from "./storage.js";
import type { Registration,Workshop } from "./types.js";
import { day,deny,hour,id,integer,interval,label,object,overlaps,reject,choice } from "./rules.js";

export function addWorkshop(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","site","skill","title","start","end","trainer","seats","validDays"]);
  const site=store.get("centers",id(b.site,"承办站")).id;
  const span=interval(b.start,b.end);
  const trainer=id(b.trainer,"带教人");
  if(span.start<=now || span.end-span.start>8*hour) {
    reject("workshop_time","实训须尚未开始且不超过八小时");
  }
  const clash=store.all("workshops").find(x=>x.trainer===trainer && x.state==="open"
    && overlaps(x.start,x.end,span.start,span.end));
  if(clash) {
    reject("trainer_busy","带教人在同一时段已登记其他实训",{workshop:clash.id});
  }
  const row:Workshop={id:id(b.id),site,skill:id(b.skill,"科目"),title:label(b.title,"活动"),
    trainer,...span,seats:integer(b.seats,"座位数",1,100),
    validDays:integer(b.validDays,"有效天数",1,730),state:"open",closedAt:null};
  return store.insert("workshops",row);
}

export function joinWorkshop(store:Registry,input:unknown,now:number,person:string) {
  const b=object(input,["id","workshop"]);
  const group=store.get("workshops",id(b.workshop));
  const who=store.get("volunteers",person);
  if(group.state!=="open" || now>=group.start || who.status!=="active") {
    reject("workshop_closed","实训或志愿者目前不能接受报名");
  }
  const existing=store.all("registrations");
  const current=existing.filter(r=>r.workshop===group.id && r.state==="reserved");
  if(current.length>=group.seats || current.some(r=>r.volunteer===person)) {
    reject("workshop_full","本实训已满或此前已成功报名");
  }
  const others=existing.filter(x=>x.volunteer===person && x.state==="reserved").map(x=>store.get("workshops",x.workshop));
  const overlap=others.find(x=>x.state==="open" && overlaps(x.start,x.end,group.start,group.end));
  const shift=store.where("roster","volunteer",person).filter(x=>x.state==="confirmed").map(x=>store.get("duties",x.duty))
    .find(x=>x.cancelledAt===null && overlaps(x.start,x.end,group.start,group.end));
  if(overlap || shift) {
    reject("training_overlap","这段时间已有不能重叠的培训或值班",{workshop:overlap?.id??null,duty:shift?.id??null});
  }
  const row:Registration={id:id(b.id),workshop:group.id,volunteer:person,registeredAt:now,
    state:"reserved",confirmedAt:null,certificate:null,resultRef:null};
  return store.insert("registrations",row);
}

export function leaveWorkshop(store:Registry,input:unknown,now:number,person:string) {
  const row=store.get("registrations",id(object(input,["id"]).id));
  if(row.volunteer!==person) {
    deny();
  }
  const group=store.get("workshops",row.workshop);
  if(group.state!=="open" || now>=group.start || row.state!=="reserved") {
    reject("enrollment_locked","报名已经处理或实训已经开始");
  }
  return store.update("registrations",{...row,state:"withdrawn"});
}

export function trainingResult(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","result","reference","certificate"]);
  const record=store.get("registrations",id(b.id));
  const group=store.get("workshops",record.workshop);
  if(group.site!==site) {
    deny();
  }
  if(group.state!=="open" || now<group.end || record.state!=="reserved") {
    reject("cannot_mark_training","结课后才能给登记的人员确定一次结果");
  }
  const state=choice(b.result,["qualified","unsuccessful","absent"] as const,"实训结论");
  const resultRef=id(b.reference,"结课凭据");
  if(store.all("registrations").some(r=>r.resultRef===resultRef)) {
    reject("training_reference_used","该结课凭据已处理");
  }
  const certificate=state==="qualified" ? id(b.certificate,"资质编号") : null;
  if(certificate) {
    store.insert("credentials",{id:certificate,volunteer:record.volunteer,category:"training",subject:group.skill,
      verifiedBy:group.trainer,start:now,end:now+group.validDays*day,revokedAt:null});
  }
  return store.update("registrations",{...record,state,confirmedAt:now,certificate,resultRef});
}

export function closeWorkshop(store:Registry,input:unknown,now:number,site:string) {
  const group=store.get("workshops",id(object(input,["id"]).id));
  if(group.site!==site) {
    deny();
  }
  const remaining=store.all("registrations").filter(x=>x.workshop===group.id && x.state==="reserved");
  if(now<group.end || remaining.length || group.state!=="open") {
    reject("workshop_open_work","请在课程结束后核对所有报名人的实训结果",{pending:remaining.map(x=>x.id)});
  }
  return store.update("workshops",{...group,state:"closed",closedAt:now});
}

export function cancelWorkshop(store:Registry,input:unknown,now:number) {
  const group=store.get("workshops",id(object(input,["id"]).id));
  if(now>=group.start || group.state!=="open") {
    reject("workshop_started","只可取消尚未开始的实训");
  }
  for(const row of store.all("registrations").filter(x=>x.workshop===group.id && x.state==="reserved")) {
    store.update("registrations",{...row,state:"withdrawn"});
  }
  return store.update("workshops",{...group,state:"cancelled",closedAt:now});
}

export function courseList(store:Registry,site:string|undefined,person?:string) {
  const groups=store.all("workshops").filter(x=>!site || x.site===site);
  const rows=store.all("registrations");
  return groups.sort((a,b)=>a.start-b.start || a.id.localeCompare(b.id)).map(group=>{
    const entries=rows.filter(r=>r.workshop===group.id);
    return {group,remaining:group.seats-entries.filter(x=>x.state==="reserved").length,
      registrations:person ? entries.filter(x=>x.volunteer===person) : entries};
  });
}
