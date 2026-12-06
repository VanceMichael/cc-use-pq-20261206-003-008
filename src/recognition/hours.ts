import type { Registry } from "../registry/storage.js";
import type { Credit,HoursSheet,Visit } from "../registry/types.js";
import { beijingDay,day,deny,id,integer,interval,label,minute,object,reject,total } from "../registry/rules.js";
import { centered } from "../service/presence.js";

export function eligibleMinutes(store:Registry,visit:Visit) {
  if(visit.last===null) {
    reject("visit_open","未签退的工作不可核定");
  }
  const breaks=store.where("breaks","visit",visit.id);
  const units=new Map<number,number>();
  for(let d=beijingDay(visit.first); d<visit.last; d+=day) {
    const from=Math.max(d,visit.first);
    const until=Math.min(d+day,visit.last);
    const downtime=total(breaks,stop=>Math.max(0,Math.min(stop.end,until)-Math.max(stop.start,from)));
    units.set(d,Math.floor((until-from-downtime)/minute));
  }
  return units;
}

export function confirmHours(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","visit","source"]);
  const visit=store.get("visits",id(b.visit));
  const duty=centered(store.get("duties",visit.duty),site);
  const source=id(b.source,"核对凭证");
  const root=id(b.id);
  if(duty.closedAt===null || store.where("credits","visit",visit.id).length) {
    reject("hours_not_confirmable","须先关班且该到岗记录未核定");
  }
  const dayMinutes=eligibleMinutes(store,visit);
  const rows:Credit[]=[];
  for(const [businessDay,minutes] of dayMinutes) {
    if(minutes>0) {
      const row:Credit={id:root+"."+(rows.length+1),visit:visit.id,volunteer:visit.volunteer,
        center:site,duty:duty.id,day:businessDay,minutes,at:now,kind:"initial",source,sheet:null};
      rows.push(store.insert("credits",row));
    }
  }
  if(!rows.length) {
    reject("no_minutes","没有完整分钟可以确认");
  }
  return {visit:visit.id,credits:rows,recognized:total(rows,x=>x.minutes)};
}

export function correctHours(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","visit","day","minutes","source"]);
  const visit=store.get("visits",id(b.visit));
  const duty=centered(store.get("duties",visit.duty),site);
  const dayStart=integer(b.day,"实际服务日",1,Number.MAX_SAFE_INTEGER);
  const rows=store.where("credits","visit",visit.id).filter(x=>x.day===dayStart);
  const cap=eligibleMinutes(store,visit).get(dayStart);
  if(!rows.length || cap===undefined || duty.closedAt===null) {
    reject("no_hours_to_correct","该实际服务日没有已核定工时");
  }
  const current=total(rows,x=>x.minutes);
  const changed=integer(b.minutes,"更正后的当日分钟",0,cap);
  if(changed===current) {
    reject("no_change","更正没有改变核定时间");
  }
  const source=id(b.source,"更正依据");
  if(rows.some(x=>x.source===source)) {
    reject("source_reused","同一份依据已用于这天的工时");
  }
  return store.insert("credits",{
    id:id(b.id),visit:visit.id,volunteer:visit.volunteer,center:site,duty:duty.id,day:dayStart,
    minutes:changed-current,at:now,kind:"correction",source,sheet:null,
  });
}

export function volunteerCredits(store:Registry,volunteer:string,from:number,until:number) {
  const credits=store.where("credits","volunteer",volunteer)
    .filter(x=>x.day>=from && x.day<until).sort((a,b)=>a.day-b.day || a.at-b.at || a.id.localeCompare(b.id));
  const byDay=new Map<number,number>();
  for(const row of credits) {
    byDay.set(row.day,(byDay.get(row.day)??0)+row.minutes);
  }
  return {volunteer,from,until,minutes:total(credits,x=>x.minutes),credits,
    days:[...byDay].map(([day,minutes])=>({day,minutes}))};
}

export function issueHoursSheet(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","volunteer","from","until"]);
  const volunteer=store.get("volunteers",id(b.volunteer)).id;
  const range=interval(b.from,b.until);
  if(range.start!==beijingDay(range.start) || range.end!==beijingDay(range.end) || range.end>now) {
    reject("not_closed_period","出具记录须按已结束的北京时间自然日");
  }
  const available=volunteerCredits(store,volunteer,range.start,range.end).credits.filter(x=>x.sheet===null);
  if(!available.length) {
    reject("no_new_credits","此范围没有尚未出具的核定或更正");
  }
  const sheet:HoursSheet={id:id(b.id),volunteer,from:range.start,until:range.end,
    creditIds:available.map(x=>x.id),issuedAt:now,minutes:total(available,x=>x.minutes),voidedAt:null,reason:null};
  store.insert("sheets",sheet);
  for(const entry of available) {
    store.update("credits",{...entry,sheet:sheet.id});
  }
  return sheet;
}

export function sheetDetail(store:Registry,id:string,volunteer?:string) {
  const sheet=store.get("sheets",id);
  if(volunteer && sheet.volunteer!==volunteer) {
    deny();
  }
  const entries=sheet.creditIds.map(x=>store.get("credits",x));
  const balanced=entries.every(x=>x.volunteer===sheet.volunteer && x.day>=sheet.from && x.day<sheet.until)
    && total(entries,x=>x.minutes)===sheet.minutes;
  return {sheet,entries,balanced};
}

export function voidSheet(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","reason"]);
  const {sheet,entries,balanced}=sheetDetail(store,id(b.id));
  if(sheet.voidedAt!==null || !balanced || now<sheet.issuedAt) {
    reject("cannot_void_sheet","已经作废或记录不一致");
  }
  for(const row of entries.filter(x=>x.sheet===sheet.id)) {
    store.update("credits",{...row,sheet:null});
  }
  sheet.voidedAt=now;
  sheet.reason=label(b.reason,"证明作废依据");
  return store.update("sheets",sheet);
}
