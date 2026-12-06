import type { Registry } from "../registry/storage.js";
import type { Visit } from "../registry/types.js";
import { overlaps,total } from "../registry/rules.js";
import { eligibleMinutes,sheetDetail } from "./hours.js";
import { calendarMonth,expenseBalance } from "./expenses.js";

interface Finding {kind:string;id:string;reason:string}
function visitIssues(store:Registry,visit:Visit,others:Visit[]) {
  const findings:Finding[]=[];
  const roster=store.get("roster",visit.roster);
  const duty=store.get("duties",visit.duty);
  if(roster.volunteer!==visit.volunteer || roster.duty!==duty.id || visit.recordedBy!==duty.center ||
     visit.first<duty.start || (visit.last!==null && (visit.last<=visit.first || visit.last>duty.end))) {
    findings.push({kind:"attendance",id:visit.id,reason:"签到与实际班次和归属不符"});
  }
  for(const other of others) {
    if(other.id>visit.id && other.volunteer===visit.volunteer &&
      overlaps(visit.first,visit.last??Infinity,other.first,other.last??Infinity)) {
      findings.push({kind:"overlap",id:visit.id,reason:"和 "+other.id+" 的实际在场时间重叠"});
    }
  }
  if(visit.last!==null) {
    const cap=eligibleMinutes(store,visit);
    const credits=store.where("credits","visit",visit.id);
    for(const day of new Set(credits.map(x=>x.day))) {
      const active=credits.filter(x=>x.day===day);
      const recognized=total(active,x=>x.minutes);
      if(recognized<0 || recognized>(cap.get(day)??0) || active.filter(x=>x.kind==="initial").length!==1) {
        findings.push({kind:"credited_time",id:visit.id,reason:"核定时间超范围或重复建账"});
      }
    }
  }
  return findings;
}

export function auditNetwork(store:Registry) {
  const visits=store.all("visits");
  const sheets=store.all("sheets");
  const expenses=store.all("expenses");
  const requests=store.all("requests");
  const findings=visits.flatMap(visit=>visitIssues(store,visit,visits));
  for(const sheet of sheets) {
    const {balanced,entries}=sheetDetail(store,sheet.id);
    if(!balanced || (sheet.voidedAt===null && entries.some(row=>row.sheet!==sheet.id))) {
      findings.push({kind:"sheet",id:sheet.id,reason:"证明与其绑定的工时凭证不一致"});
    }
  }
  for(const site of new Set(expenses.map(x=>x.center))) {
    const periods=new Set(expenses.filter(x=>x.center===site).map(x=>calendarMonth(x.incurredAt)));
    for(const month of periods) {
      if(expenseBalance(store,site,month).remaining<0) {
        findings.push({kind:"budget",id:site,reason:"已承诺及已付款超过月度额度"});
      }
    }
  }
  for(const kit of store.all("kits")) {
    const loans=store.where("loans","center",kit.center).filter(x=>x.returnedAt===null && x.kits.includes(kit.id));
    if((kit.custody===null && loans.length>0) ||
      (kit.custody!==null && (loans.length!==1 || loans[0].id!==kit.custody || kit.condition!=="usable"))) {
      findings.push({kind:"kit_custody",id:kit.id,reason:"在库器材和活动借用单的保管关系不符"});
    }
  }
  for(const booking of store.all("appointments").filter(x=>x.status==="arrived")) {
    const request=booking.request ? store.find("requests",booking.request) : null;
    if(!request || request.duty!==booking.duty || request.center!==booking.center || request.language!==booking.language) {
      findings.push({kind:"appointment",id:booking.id,reason:"现场兑换没有对应的同班事项"});
    }
  }
  for(const request of requests.filter(x=>x.state==="referred")) {
    const onward=store.all("referrals").filter(x=>x.fromRequest===request.id && x.acceptedAt!==null);
    if(onward.length!==1 || !onward[0].replacement || !store.find("requests",onward[0].replacement)) {
      findings.push({kind:"referral",id:request.id,reason:"事项移交没有唯一的有效接收记录"});
    }
  }
  return {valid:findings.length===0,findings,records:{visits:visits.length,sheets:sheets.length,expenses:expenses.length,requests:requests.length}};
}

export function closeout(store:Registry,site:string,from:number,until:number) {
  const duties=store.where("duties","center",site).filter(x=>overlaps(x.start,x.end,from,until));
  return {site,from,until,shifts:duties.map(duty=>{
    const visits=store.where("visits","duty",duty.id);
    const requests=store.where("requests","duty",duty.id);
    const credits=store.where("credits","duty",duty.id);
    const unfinished=visits.filter(x=>x.last===null).map(x=>x.id);
    const credited=new Set(credits.map(x=>x.visit));
    return {duty:duty.id,title:duty.title,closed:duty.closedAt!==null,unfinished,
      missingCredit:visits.filter(x=>x.last!==null && !credited.has(x.id)).map(x=>x.id),
      totalMinutes:total(credits,x=>x.minutes),settled:credits.filter(x=>x.sheet!==null).map(x=>x.id),
      openRequests:requests.filter(x=>x.state==="waiting" || x.state==="serving").map(x=>x.id)};
  })};
}
