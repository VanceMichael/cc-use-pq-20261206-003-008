import type { Registry } from "../registry/storage.js";
import type { Duty,Position,Volunteer } from "../registry/types.js";
import { overlaps,total,RuleError } from "../registry/rules.js";
import { credentialProblems,validatePlacement } from "./placement.js";
import { downtime,suspended } from "../service/closure.js";
import { activePresence,presenceView } from "../service/presence.js";

function invitations(store:Registry,duty:Duty,now:number) {
  return store.where("roster","duty",duty.id).filter(x=>x.state==="confirmed" ||
    (x.state==="invited" && x.expires>now));
}

function opportunity(store:Registry,duty:Duty,position:Position,person:Volunteer,now:number) {
  try {
    validatePlacement(store,duty,position,person.id,now);
    return {volunteer:person.id,partner:person.partner,eligible:true,blockers:null};
  } catch(error) {
    if(!(error instanceof RuleError) || error.code!=="not_eligible") {
      throw error;
    }
    return {volunteer:person.id,partner:person.partner,eligible:false,blockers:error.context};
  }
}
export function unfilledCandidates(store:Registry,duty:Duty,now:number) {
  const roster=invitations(store,duty,now);
  const chosen=new Set(roster.map(x=>x.volunteer));
  const people=store.all("volunteers").filter(x=>!chosen.has(x.id) && x.status==="active");
  return duty.positions.map(position=>{
    const assigned=roster.filter(x=>x.position===position.id);
    const confirmed=assigned.filter(x=>x.state==="confirmed");
    const expiredQualifications=confirmed.flatMap(x=>{
      const issues=credentialProblems(store,x.volunteer,position,Math.max(now,duty.start),duty.end);
      return issues.length ? [{volunteer:x.volunteer,issues}] : [];
    });
    const recommended=people.map(p=>opportunity(store,duty,position,p,now));
    return {
      position:position.id,language:position.language,capacity:position.capacity,
      seatsAvailable:position.capacity-assigned.length,confirmed:confirmed.length,
      unfilled:Math.max(0,position.minimum-confirmed.length+expiredQualifications.length),
      qualificationChanges:expiredQualifications,qualified:recommended.filter(x=>x.eligible),
      notSuitable:recommended.filter(x=>!x.eligible),
    };
  });
}

function issueDemand(store:Registry,duty:Duty,now:number) {
  const people=activePresence(store,duty,now);
  const open=store.where("requests","duty",duty.id).filter(x=>x.state==="waiting" || x.state==="serving");
  const busy=new Set(open.filter(x=>x.state==="serving").map(x=>x.volunteer));
  const languages=new Set([...open.map(x=>x.language),...duty.positions.flatMap(p=>p.language?[p.language]:[])]);
  return [...languages].sort().map(language=>{
    const staff=people.filter(x=>x.position.language===language && !busy.has(x.visit.volunteer));
    const lead=!suspended(store,duty.id) && people.some(x=>x.position.kind==="lead");
    const waiting=open.filter(x=>x.language===language && x.state==="waiting");
    return {
      language,waiting:waiting.length,canAssist:lead ? staff.map(x=>x.visit.volunteer) : [],
      earliest:waiting.length ? Math.min(...waiting.map(x=>x.openedAt)) : null,
      hasLead:lead,
    };
  });
}

export function stationPlan(store:Registry,site:string,from:number,until:number,now:number) {
  const center=store.get("centers",site);
  const rows=store.where("duties","center",site).filter(x=>
    x.publishedAt!==null && x.cancelledAt===null && overlaps(x.start,x.end,from,until))
    .sort((a,b)=>a.start-b.start || a.id.localeCompare(b.id));
  const shifts=rows.map(duty=>{
    const next=now<duty.start ? unfilledCandidates(store,duty,now) : null;
    const active=duty.start<=now && now<duty.end;
    return {
      id:duty.id,center:site,service:duty.service,title:duty.title,
      start:duty.start,end:duty.end,closed:duty.closedAt!==null,
      recruitment:next,interruptions:downtime(store,duty.id,duty.start,Math.min(now,duty.end)),staffing:presenceView(store,duty,now),demand:active?issueDemand(store,duty,now):[],
    };
  });
  return {site,center:center.name,from,until,shifts};
}

export function districtCover(store:Registry,district:string,now:number) {
  const centers=store.all("centers").filter(x=>x.district===district);
  const checked=centers.map(center=>{
    const running=store.where("duties","center",center.id).filter(x=>
      x.publishedAt!==null && x.cancelledAt===null && x.closedAt===null && x.start<=now && now<x.end);
    return {
      center:center.id,services:running.map(duty=>({service:duty.service,demand:issueDemand(store,duty,now)})),
    };
  });
  const languages=[...new Set(checked.flatMap(x=>x.services.flatMap(s=>s.demand.map(d=>d.language))))].sort();
  return {district,asOf:now,centers:checked,languageTotals:languages.map(language=>{
    const queues=checked.flatMap(x=>x.services.flatMap(y=>y.demand)).filter(x=>x.language===language);
    return {language,waiting:total(queues,x=>x.waiting),staffWithTime:total(queues,x=>x.canAssist.length)};
  })};
}
