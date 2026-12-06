import type { Registry } from "../registry/storage.js";
import type { Duty,ServiceRequest } from "../registry/types.js";
import { deny,id,label,object,reject } from "../registry/rules.js";
import { suspended } from "./closure.js";
import { activePresence,centered,liveDuty } from "./presence.js";

export function addRequest(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","duty","language","summary"]);
  const duty=centered(store.get("duties",id(b.duty)),site);
  const language=id(b.language,"服务语种");
  if(!liveDuty(duty,now) || suspended(store,duty.id)) {
    reject("desk_closed","服务站当前没有这个公开班次");
  }
  if(!store.get("centers",site).languages.includes(language)) {
    reject("language_not_offered","服务站未登记提供这个语种");
  }
  const row:ServiceRequest={id:id(b.id),center:site,duty:duty.id,service:duty.service,
    language,summary:label(b.summary,"事项概述",400),openedAt:now,
    completedAt:null,result:null,steward:null,volunteer:null,referral:null,state:"waiting"};
  return store.insert("requests",row);
}

export function deskCandidate(store:Registry,duty:Duty,volunteer:string,language:string,now:number) {
  const who=activePresence(store,duty,now).find(x=>x.visit.volunteer===volunteer && x.position.language===language);
  if(!who || suspended(store,duty.id) || !activePresence(store,duty,now).some(x=>x.position.kind==="lead")) {
    reject("coverage_missing","该语种须有实际到岗且仍有资质的志愿者，并有值班负责人");
  }
  const working=store.where("requests","volunteer",volunteer).some(x=>x.state==="serving");
  if(working) {
    reject("volunteer_occupied","该志愿者正在协助另一事项");
  }
  return who;
}

export function beginRequest(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","volunteer","steward"]);
  const row=store.get("requests",id(b.id));
  const duty=centered(store.get("duties",row.duty),site);
  if(row.state!=="waiting" || !liveDuty(duty,now)) {
    reject("cannot_begin","事项不在可领取状态");
  }
  const volunteer=id(b.volunteer);
  deskCandidate(store,duty,volunteer,row.language,now);
  return store.update("requests",{...row,state:"serving",volunteer,steward:id(b.steward,"值班操作人")});
}
export function finishRequest(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","result"]);
  const row=store.get("requests",id(b.id));
  if(row.center!==site) {
    deny();
  }
  if(row.state!=="serving" && row.state!=="waiting") {
    reject("cannot_close_request","事项已经办结或移交");
  }
  return store.update("requests",{...row,state:"closed",completedAt:now,result:label(b.result,"办理原因或结论")});
}

export function releaseRequest(store:Registry,input:unknown,site:string) {
  const b=object(input,["id","reason"]);
  const row=store.get("requests",id(b.id));
  if(row.center!==site) {
    deny();
  }
  if(row.state!=="serving") {
    reject("nothing_to_release","该事项未被值班人员领取");
  }
  const reason=label(b.reason,"退回排队依据");
  return {request:store.update("requests",{...row,state:"waiting",steward:null,volunteer:null}),reason};
}
