import type { Registry } from "../registry/storage.js";
import { bookAppointment,bookings,cancelAppointment,markArrived } from "../service/appointments.js";
import { reopenDesk,suspendDesk } from "../service/closure.js";
import { addWorkshop,cancelWorkshop,closeWorkshop,courseList,joinWorkshop,leaveWorkshop,trainingResult } from "../registry/workshop.js";
import { checkoutKit,inspectKit,kitDesk,registerKit,returnKit } from "../service/kits.js";
import { addAgreement,claimSeats,closeAgreement,partnerOverview,releaseSeats } from "../roster/partners.js";
import { noticesForSite,publishNotice,retractNotice } from "../service/notices.js";
import { center,certify,enroll,publicProfile,revoke,setStatus } from "../registry/people.js";
import { beijingDay,day,id,integer,invalid,time,type Input } from "../registry/rules.js";
import { draft,openDuties,publish } from "../roster/duties.js";
import { accept,addOffer,offerAvailability,personalRoster,retractAvailability,withdraw } from "../roster/placement.js";
import { districtCover,stationPlan } from "../roster/planning.js";
import { cancelDuty,closeDuty,enterBreak,leaveVisit,startVisit } from "../service/presence.js";
import { addRequest,beginRequest,finishRequest,releaseRequest } from "../service/requests.js";
import { proposeReferral,refuseReferral,siteQueue,takeReferral } from "../service/referral.js";
import { confirmHours,correctHours,issueHoursSheet,sheetDetail,voidSheet,volunteerCredits } from "../recognition/hours.js";
import { calendarMonth,decideExpense,expenseBalance,payExpense,personalExpenses,replaceBudget,submitExpense } from "../recognition/expenses.js";
import { districtSummary,stationSummary } from "../recognition/network.js";
import { auditNetwork,closeout } from "../recognition/audit.js";
import type { Account,Role } from "./access.js";

interface Mutation {
  roles:Role[];
  subject:string;
  run:(s:Registry,b:Input,n:number,a:Account)=>unknown;
}
interface View {
  roles:Role[];
  run:(s:Registry,q:URLSearchParams,n:number,a:Account)=>unknown;
}
const coord:Role[]=["coordinator"];
const field:Role[]=["station"];
const person:Role[]=["volunteer"];
const finance:Role[]=["finance"];

function mutation(roles:Role[],subject:string,run:Mutation["run"]):Mutation {
  return {roles,subject,run};
}
function view(roles:Role[],run:View["run"]):View {
  return {roles,run};
}

export const mutations=new Map<string,Mutation>(Object.entries({
  "/coordinator/course":mutation(coord,"id",addWorkshop),
  "/coordinator/cancel-course":mutation(coord,"id",cancelWorkshop),
  "/coordinator/kit":mutation(coord,"id",registerKit),
  "/self/course":mutation(person,"workshop",(s,b,n,a)=>joinWorkshop(s,b,n,a.id)),
  "/self/leave-course":mutation(person,"id",(s,b,n,a)=>leaveWorkshop(s,b,n,a.id)),
  "/station/training-result":mutation(field,"id",(s,b,n,a)=>trainingResult(s,b,n,a.id)),
  "/station/training-close":mutation(field,"id",(s,b,n,a)=>closeWorkshop(s,b,n,a.id)),
  "/station/checkout-kit":mutation(field,"visit",(s,b,n,a)=>checkoutKit(s,b,n,a.id)),
  "/station/return-kit":mutation(field,"id",(s,b,n,a)=>returnKit(s,b,n,a.id)),
  "/station/inspect-kit":mutation(field,"id",(s,b,_,a)=>inspectKit(s,b,a.id)),
  "/coordinator/partner":mutation(coord,"site",addAgreement),
  "/coordinator/close-partner":mutation(coord,"id",closeAgreement),
  "/station/claim-seats":mutation(field,"duty",(s,b,n,a)=>claimSeats(s,b,n,a.id)),
  "/station/release-seats":mutation(field,"id",(s,b,n,a)=>releaseSeats(s,b,n,a.id)),
  "/station/notice":mutation(field,"id",(s,b,n,a)=>publishNotice(s,b,n,a.id)),
  "/station/retract-notice":mutation(field,"id",(s,b,n,a)=>retractNotice(s,b,n,a.id)),
  "/coordinator/centers":mutation(coord,"id",center),
  "/coordinator/people":mutation(coord,"id",enroll),
  "/coordinator/status":mutation(coord,"id",setStatus),
  "/coordinator/certify":mutation(coord,"volunteer",(s,b,n,a)=>certify(s,b,n,a.id)),
  "/coordinator/revoke":mutation(coord,"id",revoke),
  "/coordinator/draft":mutation(coord,"id",draft),
  "/coordinator/publish":mutation(coord,"id",publish),
  "/coordinator/sheets":mutation(coord,"volunteer",issueHoursSheet),
  "/coordinator/void-sheet":mutation(coord,"id",voidSheet),
  "/self/availability":mutation(person,"id",(s,b,n,a)=>offerAvailability(s,b,n,a.id)),
  "/self/retract-availability":mutation(person,"id",(s,b,n,a)=>retractAvailability(s,b,n,a.id)),
  "/self/accept":mutation(person,"id",(s,b,n,a)=>accept(s,b,n,a.id)),
  "/self/expense":mutation(person,"id",(s,b,n,a)=>submitExpense(s,b,n,a.id)),
  "/station/book":mutation(field,"duty",(s,b,n,a)=>bookAppointment(s,b,n,a.id)),
  "/station/arrived-booking":mutation(field,"id",(s,b,n,a)=>markArrived(s,b,n,a.id)),
  "/station/cancel-booking":mutation(field,"id",(s,b,n,a)=>cancelAppointment(s,b,n,a.id)),
  "/station/suspend":mutation(field,"duty",(s,b,n,a)=>suspendDesk(s,b,n,a.id)),
  "/station/reopen":mutation(field,"id",(s,b,n,a)=>reopenDesk(s,b,n,a.id)),
  "/station/offer":mutation(field,"duty",(s,b,n,a)=>addOffer(s,b,n,a.id)),
  "/station/withdraw":mutation(["station","volunteer"],"id",withdraw),
  "/station/cancel":mutation(field,"id",(s,b,n,a)=>cancelDuty(s,b,n,a.id)),
  "/station/close":mutation(field,"id",(s,b,n,a)=>closeDuty(s,b,n,a.id)),
  "/station/arrive":mutation(field,"roster",(s,b,n,a)=>startVisit(s,b,n,a.id)),
  "/station/leave":mutation(field,"id",(s,b,n,a)=>leaveVisit(s,b,n,a.id)),
  "/station/break":mutation(field,"visit",(s,b,n,a)=>enterBreak(s,b,n,a.id)),
  "/station/request":mutation(field,"duty",(s,b,n,a)=>addRequest(s,b,n,a.id)),
  "/station/begin":mutation(field,"id",(s,b,n,a)=>beginRequest(s,b,n,a.id)),
  "/station/finish":mutation(field,"id",(s,b,n,a)=>finishRequest(s,b,n,a.id)),
  "/station/release-request":mutation(field,"id",(s,b,_,a)=>releaseRequest(s,b,a.id)),
  "/station/propose":mutation(field,"request",(s,b,n,a)=>proposeReferral(s,b,n,a.id)),
  "/station/take":mutation(field,"id",(s,b,n,a)=>takeReferral(s,b,n,a.id)),
  "/station/refuse":mutation(field,"id",(s,b,n,a)=>refuseReferral(s,b,n,a.id)),
  "/station/confirm-hours":mutation(field,"visit",(s,b,n,a)=>confirmHours(s,b,n,a.id)),
  "/station/correct-hours":mutation(field,"visit",(s,b,n,a)=>correctHours(s,b,n,a.id)),
  "/station/expense":mutation(field,"id",(s,b,n,a)=>decideExpense(s,b,n,a.id)),
  "/finance/budget":mutation(finance,"center",replaceBudget),
  "/finance/pay":mutation(finance,"id",payExpense),
}));

export function queryId(query:URLSearchParams,name:string) {
  return id(query.get(name),name);
}
function numeral(query:URLSearchParams,name:string,fallback:number) {
  const found=query.get(name);
  if(found===null) {
    return fallback;
  }
  if(!/^\d+$/.test(found)) {
    invalid(name+" 须为整数");
  }
  return Number(found);
}
export function range(query:URLSearchParams,now:number) {
  const from=time(numeral(query,"from",beijingDay(now)));
  const until=time(numeral(query,"until",from+day));
  if(from>=until || until-from>31*day) {
    invalid("查询范围须大于零且不超过三十一天");
  }
  return {from,until};
}
function personID(actor:Account,query:URLSearchParams) {
  return actor.role==="volunteer" ? actor.id : queryId(query,"volunteer");
}
function siteID(actor:Account,query:URLSearchParams) {
  return actor.role==="station" ? actor.id : queryId(query,"site");
}
export function viewPublic(s:Registry,q:URLSearchParams,n:number) {
  const {from,until}=range(q,n);
  return {duties:openDuties(s,from,until,q.has("district")?queryId(q,"district"):undefined)};
}

export const views=new Map<string,View>(Object.entries({
  "/coordinator/courses":view(["coordinator","station"],(s,q,_,a)=>courseList(s,a.role==="station" ? a.id : q.has("site")?queryId(q,"site"):undefined)),
  "/self/course":view(person,(s,_,__,a)=>courseList(s,undefined,a.id)),
  "/station/kits":view(["station","coordinator"],(s,q,n,a)=>kitDesk(s,siteID(a,q),n)),
  "/coordinator/summary":view(coord,(s,q,n)=>{
    const {from,until}=range(q,n);
    return districtSummary(s,queryId(q,"district"),from,until,n);
  }),
  "/station/summary":view(["coordinator","station"],(s,q,n,a)=>{
    const {from,until}=range(q,n);
    return stationSummary(s,siteID(a,q),from,until,n);
  }),
  "/coordinator/network":view(coord,(s,q,n)=>districtCover(s,queryId(q,"district"),n)),
  "/coordinator/audit":view(["coordinator","finance"],s=>auditNetwork(s)),
  "/coordinator/history":view(coord,(s,q)=>s.history(queryId(q,"subject"),
    integer(numeral(q,"after",0),"起点",0,Number.MAX_SAFE_INTEGER),
    integer(numeral(q,"limit",30),"限制",1,100))),
  "/self/profile":view(["volunteer","coordinator"],(s,q,n,a)=>publicProfile(s,personID(a,q),n)),
  "/self/duties":view(["volunteer","coordinator"],(s,q,n,a)=>{
    const {from,until}=range(q,n);
    return personalRoster(s,personID(a,q),from,until,n);
  }),
  "/self/hours":view(["volunteer","coordinator"],(s,q,n,a)=>{
    const {from,until}=range(q,n);
    return volunteerCredits(s,personID(a,q),from,until);
  }),
  "/self/sheets":view(["volunteer","coordinator"],(s,q,_,a)=>sheetDetail(s,queryId(q,"id"),a.role==="volunteer"?a.id:undefined)),
  "/self/expense":view(person,(s,_,__,a)=>personalExpenses(s,a.id)),
  "/station/bookings":view(field,(s,q,n,a)=>{
    const {from,until}=range(q,n);
    return bookings(s,a.id,from,until,n);
  }),
  "/station/notices":view(field,(s,_,n,a)=>noticesForSite(s,a.id,n,true)),
  "/station/partners":view(["station","coordinator"],(s,q,n,a)=>partnerOverview(s,siteID(a,q),n)),
  "/station/plan":view(["station","coordinator"],(s,q,n,a)=>{
    const {from,until}=range(q,n);
    return stationPlan(s,siteID(a,q),from,until,n);
  }),
  "/station/requests":view(field,(s,_,n,a)=>siteQueue(s,a.id,n)),
  "/station/closeout":view(["station","coordinator"],(s,q,n,a)=>{
    const {from,until}=range(q,n);
    return closeout(s,siteID(a,q),from,until);
  }),
  "/finance/budget":view(["finance","station"],(s,q,n,a)=>expenseBalance(s,siteID(a,q),
    time(numeral(q,"month",calendarMonth(n))))),
}));
