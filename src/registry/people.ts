import type { Registry } from "./storage.js";
import type { Center,Credential,Volunteer } from "./types.js";
import { choice,id,ids,integer,interval,label,object,reject } from "./rules.js";

export function center(store:Registry,input:unknown) {
  const b=object(input,["id","name","district","services","languages","monthlyBudget"]);
  const row:Center={
    id:id(b.id),name:label(b.name,"服务站站名"),district:id(b.district,"区"),
    services:ids(b.services,"服务类型",1),languages:ids(b.languages,"服务语言",1),
    monthlyBudget:integer(b.monthlyBudget,"月度预算分",0,10_000_000),
  };
  return store.insert("centers",row);
}

export function enroll(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","display","partner"]);
  const volunteer:Volunteer={
    id:id(b.id),display:label(b.display,"显示名",80),partner:id(b.partner,"合作团队"),
    status:"active",enrolledAt:now,
  };
  return store.insert("volunteers",volunteer);
}

export function setStatus(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","status"]);
  const row=store.get("volunteers",id(b.id));
  const status=choice(b.status,["active","on_leave"] as const,"登记状态");
  if(status==="on_leave") {
    const held=store.where("roster","volunteer",row.id).filter(x=>x.state==="confirmed").map(x=>store.get("duties",x.duty))
      .filter(x=>x.cancelledAt===null && x.closedAt===null && x.end>now);
    if(held.length) {
      reject("duty_still_booked","先与站点解除仍未履行的正式安排",{duties:held.map(x=>x.id)});
    }
  }
  return store.update("volunteers",{...row,status});
}

export function certify(store:Registry,input:unknown,now:number,staff:string) {
  const b=object(input,["id","volunteer","category","subject","start","end"]);
  const person=store.get("volunteers",id(b.volunteer,"志愿者"));
  const span=interval(b.start,b.end);
  if(span.end<=now || span.start<person.enrolledAt) {
    reject("invalid_credential_interval","资质须在登记之后且尚未到期");
  }
  const row:Credential={
    id:id(b.id,"资质"),volunteer:person.id,verifiedBy:staff,
    category:choice(b.category,["language","training"] as const,"资质类别"),
    subject:id(b.subject,"语种或实训科目"),...span,revokedAt:null,
  };
  return store.insert("credentials",row);
}

export function revoke(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","reason"]);
  const row=store.get("credentials",id(b.id));
  const reason=label(b.reason,"撤销依据");
  if(row.revokedAt!==null || row.end<=now) {
    reject("credential_inactive","资质已经撤销或到期");
  }
  row.revokedAt=now;
  return {credential:store.update("credentials",row),reason};
}

export function covers(row:Credential,at:number,until:number) {
  return row.start<=at && row.end>=until && (row.revokedAt===null || row.revokedAt>=until);
}

export function publicProfile(store:Registry,volunteer:string,now:number) {
  const person=store.get("volunteers",volunteer);
  const credentials=store.where("credentials","volunteer",person.id);
  return {
    person,credentials,
    availableQualifications:credentials.filter(x=>covers(x,now,now+1)).map(x=>({category:x.category,subject:x.subject,expires:x.end})),
  };
}
