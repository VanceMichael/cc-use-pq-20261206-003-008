import type { Registry } from "../registry/storage.js";
import { beijingDay,day,overlaps,total } from "../registry/rules.js";

export function stationSummary(store:Registry,site:string,from:number,until:number,now:number) {
  const center=store.get("centers",site);
  const shifts=store.where("duties","center",site).filter(x=>x.publishedAt!==null && overlaps(x.start,x.end,from,until));
  const siteRequests=store.where("requests","center",site);
  const incoming=store.where("referrals","to",site);
  const outgoing=store.where("referrals","from",site);
  const hours=store.where("credits","center",site).filter(x=>x.day>=beijingDay(from) && x.day<until);
  const activities=[];
  for(let d=beijingDay(from);d<until;d+=day) {
    const start=Math.max(from,d);
    const end=Math.min(until,d+day);
    const started=siteRequests.filter(x=>start<=x.openedAt && x.openedAt<end);
    const closed=siteRequests.filter(x=>x.state==="closed" && x.completedAt!==null && start<=x.completedAt && x.completedAt<end);
    const acceptedIn=incoming.filter(x=>x.acceptedAt!==null && start<=x.acceptedAt && x.acceptedAt<end);
    const acceptedOut=outgoing.filter(x=>x.acceptedAt!==null && start<=x.acceptedAt && x.acceptedAt<end);
    const language=[...new Set([...started,...closed].map(x=>x.language))].sort().map(code=>({
      language:code,started:started.filter(x=>x.language===code).length,closed:closed.filter(x=>x.language===code).length,
    }));
    const posted=hours.filter(x=>x.day===d);
    activities.push({day:d,started:started.length,closed:closed.length,incoming:acceptedIn.length,
      outgoing:acceptedOut.length,languages:language,confirmed:total(posted,x=>x.minutes),
      adjustments:total(posted.filter(x=>x.kind==="correction"),x=>x.minutes)});
  }
  const cohort=shifts.map(duty=>{
    const known=store.where("visits","duty",duty.id);
    const appointments=store.where("appointments","duty",duty.id);
    const commitments=store.where("roster","duty",duty.id);
    return {duty:duty.id,start:duty.start,end:duty.end,served:known.length,
      underway:duty.start<=now && duty.end>now && duty.cancelledAt===null && duty.closedAt===null,
      volunteers:commitments.filter(row=>row.acceptedAt!==null && row.state!=="withdrawn").length,
      disappeared:commitments.filter(row=>row.reason==="没有到岗").length,
      appointments:appointments.length,reached:appointments.filter(x=>x.status==="arrived").length,
      cancelled:duty.cancelledAt!==null};
  }).sort((a,b)=>a.start-b.start || a.duty.localeCompare(b.duty));
  return {site,center:center.name,from,until,activities,cohort};
}

export function districtSummary(store:Registry,district:string,from:number,until:number,now:number) {
  const centers=store.all("centers").filter(x=>x.district===district);
  const set=new Set(centers.map(x=>x.id));
  const rows=centers.map(x=>stationSummary(store,x.id,from,until,now));
  const referrals=store.all("referrals").filter(x=>x.acceptedAt!==null && x.acceptedAt>=from &&
    x.acceptedAt<until && (set.has(x.from) || set.has(x.to)));
  const move={
    betweenCenters:referrals.filter(x=>set.has(x.from) && set.has(x.to)).length,
    toOutside:referrals.filter(x=>set.has(x.from) && !set.has(x.to)).length,
    fromOutside:referrals.filter(x=>!set.has(x.from) && set.has(x.to)).length,
  };
  const byLanguage=new Map<string,{started:number;closed:number}>();
  for(const item of rows.flatMap(row=>row.activities).flatMap(day=>day.languages)) {
    const current=byLanguage.get(item.language)??{started:0,closed:0};
    current.started+=item.started;
    current.closed+=item.closed;
    byLanguage.set(item.language,current);
  }
  return {district,from,until,move,stations:rows,
    verified:total(rows,x=>total(x.activities,day=>day.confirmed)),
    languages:[...byLanguage].sort(([a],[b])=>a.localeCompare(b)).map(([language,volume])=>({language,...volume}))};
}
