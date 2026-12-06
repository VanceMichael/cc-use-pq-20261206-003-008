import type { Registry } from "../registry/storage.js";
import type { Referral,ServiceRequest } from "../registry/types.js";
import { deny,hour,id,label,object,reject,time } from "../registry/rules.js";
import { liveDuty } from "./presence.js";
import { deskCandidate } from "./requests.js";

function pending(row:Referral,now:number) {
  return row.acceptedAt===null && row.refusedAt===null && now<row.expires;
}

export function proposeReferral(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","request","toDuty","expires","reason"]);
  const source=store.get("requests",id(b.request));
  if(source.center!==site) {
    deny();
  }
  const to=store.get("duties",id(b.toDuty,"接收班次"));
  const target=store.get("centers",to.center);
  const expires=time(b.expires);
  if(to.center===site || !liveDuty(to,now) || to.service!==source.service ||
    !target.languages.includes(source.language) || expires<=now || expires>Math.min(now+2*hour,to.end) ||
    (source.state!=="waiting" && source.state!=="serving")) {
    reject("referral_not_available","事项、接收站点或交接窗口不能匹配");
  }
  if(store.all("referrals").some(x=>x.fromRequest===source.id && pending(x,now))) {
    reject("referral_pending","已有尚未答复的移交");
  }
  const row:Referral={
    id:id(b.id),from:source.center,fromRequest:source.id,to:to.center,toDuty:to.id,
    offeredAt:now,expires,acceptedAt:null,refusedAt:null,reason:label(b.reason,"移交说明"),replacement:null,
  };
  return store.insert("referrals",row);
}

export function takeReferral(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","replacement","volunteer","steward"]);
  const handoff=store.get("referrals",id(b.id));
  const source=store.get("requests",handoff.fromRequest);
  const duty=store.get("duties",handoff.toDuty);
  if(handoff.to!==site) {
    deny();
  }
  if(!pending(handoff,now) || !liveDuty(duty,now) || (source.state!=="waiting" && source.state!=="serving")) {
    reject("referral_stale","提议已过期、事项已办完或接收班次不再服务");
  }
  const volunteer=id(b.volunteer);
  deskCandidate(store,duty,volunteer,source.language,now);
  const newKey=id(b.replacement,"接收事项");
  const previous=source.referral ? store.get("referrals",source.referral) : null;
  if(previous?.from===site) {
    reject("referral_loop","不能马上转回上一个服务站");
  }
  const target:ServiceRequest={...source,id:newKey,duty:duty.id,center:site,volunteer,openedAt:now,
    steward:id(b.steward,"值班操作人"),state:"serving",referral:handoff.id};
  store.insert("requests",target);
  store.update("requests",{...source,state:"referred",completedAt:now,result:"已由其他站接手"});
  handoff.acceptedAt=now;
  handoff.replacement=newKey;
  return {handoff:store.update("referrals",handoff),target};
}

export function refuseReferral(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","reason"]);
  const handoff=store.get("referrals",id(b.id));
  if(handoff.to!==site && handoff.from!==site) {
    deny();
  }
  if(!pending(handoff,now)) {
    reject("referral_stale","移交已处理或超过期限");
  }
  return store.update("referrals",{...handoff,refusedAt:now,reason:label(b.reason,"不接收的依据")});
}

export function siteQueue(store:Registry,site:string,now:number) {
  const requests=store.where("requests","center",site).sort((a,b)=>a.openedAt-b.openedAt || a.id.localeCompare(b.id));
  const refs=store.all("referrals").filter(x=>x.to===site || x.from===site);
  return {site,open:requests.filter(x=>x.state==="waiting" || x.state==="serving"),
    completed:requests.filter(x=>x.state==="closed" || x.state==="referred"),
    incoming:refs.filter(x=>x.to===site).map(x=>({...x,pending:pending(x,now)})),
    outgoing:refs.filter(x=>x.from===site).map(x=>({...x,pending:pending(x,now)}))};
}
