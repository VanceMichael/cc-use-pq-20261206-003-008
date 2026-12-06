import type { Registry } from "../registry/storage.js";
import type { Duty,PartnerAgreement,PartnerCommitment,Position } from "../registry/types.js";
import { deny,id,ids,integer,interval,label,object,overlaps,reject,total } from "../registry/rules.js";
import { canRecruit } from "./duties.js";
import { findPosition } from "./placement.js";

export function addAgreement(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","partner","site","from","until","services","limit"]);
  const site=store.get("centers",id(b.site));
  const partner=id(b.partner,"合作团队");
  const span=interval(b.from,b.until);
  const services=ids(b.services,"可参与的服务",1);
  if(span.end<=now || services.some(x=>!site.services.includes(x))) {
    reject("partner_scope","合作期已经结束或服务超出站点已登记范围");
  }
  const current=store.all("agreements").filter(x=>x.site===site.id && x.partner===partner && x.closedAt===null);
  if(current.some(x=>overlaps(x.from,x.until,span.start,span.end) && x.services.some(y=>services.includes(y)))) {
    reject("agreement_conflict","同一时期已有同站同服务的合作约定");
  }
  const row:PartnerAgreement={id:id(b.id),partner,site:site.id,from:span.start,until:span.end,services,
    limit:integer(b.limit,"同时可提供人数",1,200),closedAt:null,closedReason:null};
  return store.insert("agreements",row);
}

function currentCommitments(store:Registry,agreement:string) {
  return store.where("commitments","agreement",agreement).filter(x=>x.releasedAt===null);
}

function forPosition(store:Registry,duty:Duty,position:Position) {
  return store.where("commitments","duty",duty.id).filter(x=>x.position===position.id && x.releasedAt===null);
}

function staffCount(store:Registry,duty:Duty,position:Position,now:number) {
  return store.where("roster","duty",duty.id).filter(x=>x.position===position.id &&
    (x.state==="confirmed" || x.state==="invited" && x.expires>now));
}

export function partnerCapacity(store:Registry,duty:Duty,position:Position,partner:string,now:number) {
  const seats=staffCount(store,duty,position,now);
  const commitments=forPosition(store,duty,position).map(row=>{
    const terms=store.get("agreements",row.agreement);
    const used=seats.filter(x=>store.get("volunteers",x.volunteer).partner===terms.partner).length;
    return {partner:terms.partner,seats:row.seats,remaining:Math.max(0,row.seats-used)};
  });
  const full=seats.length+total(commitments.filter(x=>x.partner!==partner),x=>x.remaining)>=position.capacity;
  return {full,commitments};
}

export function claimSeats(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","agreement","duty","position","seats"]);
  const terms=store.get("agreements",id(b.agreement));
  const duty=store.get("duties",id(b.duty));
  if(duty.center!==site || terms.site!==site) {
    deny();
  }
  const position=findPosition(duty,id(b.position));
  const count=integer(b.seats,"保留名额",1,position.capacity);
  if(!canRecruit(duty,now) || terms.closedAt!==null || !terms.services.includes(duty.service) ||
     duty.start<terms.from || duty.end>terms.until) {
    reject("partner_not_eligible","班次超出合作承诺范围");
  }
  const commitments=forPosition(store,duty,position);
  if(commitments.some(x=>store.get("agreements",x.agreement).partner===terms.partner)) {
    reject("partner_duplicate","本班岗位已经登记该团队席位");
  }
  const existing=staffCount(store,duty,position,now);
  const already=existing.filter(x=>store.get("volunteers",x.volunteer).partner===terms.partner).length;
  const protectedOther=partnerCapacity(store,duty,position,terms.partner,now).commitments;
  if(existing.length+Math.max(0,count-already)+total(protectedOther,x=>x.remaining)>position.capacity) {
    reject("not_enough_seats","不能占用既有报名或其他合作团队的名额");
  }
  const competing=currentCommitments(store,terms.id).map(x=>({x,d:store.get("duties",x.duty)}))
    .filter(({d})=>d.cancelledAt===null && overlaps(d.start,d.end,duty.start,duty.end));
  const marks=[duty.start,...competing.map(x=>x.d.start).filter(x=>duty.start<=x && x<duty.end)];
  if(marks.some(at=>count+total(competing.filter(({d})=>d.start<=at && at<d.end),z=>z.x.seats)>terms.limit)) {
    reject("partner_capacity","相交班次已经达到团队承诺可派的人数");
  }
  const row:PartnerCommitment={id:id(b.id),agreement:terms.id,duty:duty.id,position:position.id,
    seats:count,reservedAt:now,releasedAt:null,releaseReason:null};
  return store.insert("commitments",row);
}
export function releaseSeats(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","reason"]);
  const row=store.get("commitments",id(b.id));
  const duty=store.get("duties",row.duty);
  if(duty.center!==site) {
    deny();
  }
  if(row.releasedAt!==null || now>=duty.start) {
    reject("seat_commitment_locked","只有未开班且未释放的合作名额可释放");
  }
  return store.update("commitments",{...row,releasedAt:now,releaseReason:label(b.reason,"解除原因")});
}

export function closeAgreement(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","reason"]);
  const terms=store.get("agreements",id(b.id));
  if(terms.closedAt!==null || currentCommitments(store,terms.id).some(x=>{
    const duty=store.get("duties",x.duty);
    return duty.cancelledAt===null && duty.end>now;
  })) {
    reject("agreement_has_commitments","有未履行的场次承诺，需要先办理");
  }
  return store.update("agreements",{...terms,closedAt:now,closedReason:label(b.reason,"终止原因")});
}
export function partnerOverview(store:Registry,site:string,now:number) {
  const agreements=store.where("agreements","site",site);
  return {site,agreements:agreements.map(terms=>{
    const commitments=store.where("commitments","agreement",terms.id).map(row=>{
      const duty=store.get("duties",row.duty);
      const position=findPosition(duty,row.position);
      const filled=staffCount(store,duty,position,now).filter(x=>store.get("volunteers",x.volunteer).partner===terms.partner);
      return {id:row.id,duty:row.duty,position:position.id,seats:row.seats,released:row.releasedAt!==null,
        cancelled:duty.cancelledAt!==null,notYetStarted:now<duty.start,filled:filled.length};
    });
    return {terms,commitments};
  })};
}
